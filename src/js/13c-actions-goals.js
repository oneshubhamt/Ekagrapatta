/* =========================================================================
 * 6C. GOAL / TRACK & DOMAIN LIFECYCLE ACTIONS
 * ========================================================================= */
function openGoalManager(focusAddDomain = false, initialGoalId = null) {
  gm.viewMode = 'manage';
  gm.creating = false;
  gm.selectedGoalId = (initialGoalId && findGoalById(initialGoalId)) ? initialGoalId : getActiveGoal().id;
  gm.renamingDomainId = null;
  gm.confirmDeleteId = null;
  resetGmSubpanels();
  byId('gm-add-domain-input').value = '';
  openModal('goal-manager-modal', focusAddDomain ? '#gm-add-domain-input' : '#gm-edit-name', renderGoalManager);
}

function setGoalManagerView(nextMode) {
  const clean = nextMode === 'archive' ? 'archive' : 'manage';
  if (gm.viewMode === clean) return false;
  gm.viewMode = clean;
  if (clean === 'archive') {
    gm.creating = false;
    gm.renamingDomainId = null;
    resetGmSubpanels();
  }
  renderGoalManager(true);
  return true;
}

function setSelectedGoalAccent(token) {
  if (!ensureWritable()) return false;
  if (!GOAL_ACCENT_TOKENS.includes(token)) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.accentToken === token) return false;
  const goalId = g.id;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (tgt) { tgt.accentToken = token; tgt.updatedAt = Date.now(); }
  }, { meta: false, goalId, immediate: true })) return false;
  renderGoalManager(false);
  renderGoalStrip();
  renderStageChrome();
  renderSessionLog();
  invalidateViews(['plan', 'insights']);
  return true;
}

function openGoalLastDomainNote(goalId) {
  const g = findGoalById(goalId);
  if (!g) return false;
  const lastDom = findLastTouchedDomainForGoal(state, g);
  if (!lastDom) {
    showToast('No domain note available for this item.');
    return false;
  }
  if (!byId('goal-manager-modal').hidden) closeModal('goal-manager-modal');
  openNotesDrawer('domain', null, lastDom.id);
  return true;
}

function resumeGoalFromPlan(goalId) {
  if (!ensureWritable()) return false;
  const g = findGoalById(goalId);
  if (!g || isGoalTerminal(g)) return false;
  if (!activateGoal(g.id, true)) return false;
  setWorkspaceView('focus');
  showToast(`Resumed "${g.name}".`);
  return true;
}

function syncActiveDomainPosture(goal) {
  if (goal.id !== state.activeGoalContextId) return;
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
    if (tgt) { tgt.domains.push(newDom); tgt.updatedAt = Date.now(); }
  }, { meta: false, goalId, immediate: true });
  inp.value = '';
  renderGoalManager(false);
  renderDomainAndIntent();
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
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
      const tgtGoal = findGoalById(goalId);
      const tgt = tgtGoal ? tgtGoal.domains.find((d) => d.id === domainId) : null;
      if (tgt) { tgt.name = nextName; tgtGoal.updatedAt = Date.now(); }
    }, { meta: false, goalId, immediate: true });
  }
  if (goalId === state.activeGoalContextId && domainId === state.activeDomainId) syncActiveFocusContext();
  gm.renamingDomainId = null;
  renderGoalManager(false);
  renderDomainAndIntent();
  renderStageChrome();
  renderRestView();
  renderSessionLog();
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  focusDomainRenameBtn(domainId);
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

  const now = Date.now();
  const created = {
    id: makeId(gm.newKind),
    kind: gm.newKind,
    name,
    accentToken: defaultAccentForKind(gm.newKind),
    status: 'planned',
    createdAt: now,
    startDate: '',
    targetDate,
    tentative,
    pauseState: null,
    closedAt: null,
    updatedAt: now,
    phases: [],
    cycles: [],
    domains: [{ id: makeId('dom'), name: firstDomName, defaultPosture: 'seated', archived: false }],
    pattaSnapshot: null
  };
  if (!storage.mutate(() => { state.goals.push(created); }, { meta: false, goalId: created.id, immediate: true })) return false;
  gm.creating = false;
  gm.selectedGoalId = created.id;
  renderGoalManager();
  renderGoalStrip();
  invalidateViews(['plan']);
  showToast(`Created ${gm.newKind === 'track' ? 'Track' : 'Goal'} "${name}" (Planned).`);
  return true;
}

function confirmKindSwitchLoss(goal, nextKind) {
  if (!goal || goal.kind === nextKind) return true;
  if (typeof window.confirm !== 'function') return true;
  if (goal.kind === 'goal' && nextKind === 'track' && (goal.phases?.length || 0) > 0) {
    const n = goal.phases.length;
    return window.confirm(`Switch "${goal.name}" to a Track?\n\nThis clears its ${n} Goal ${n === 1 ? 'phase' : 'phases'}. Your logged focus sessions stay intact.`);
  }
  if (goal.kind === 'track' && nextKind === 'goal' && (goal.cycles?.length || 0) > 0) {
    const n = goal.cycles.length;
    return window.confirm(`Switch "${goal.name}" to a Goal?\n\nThis clears its ${n} Track ${n === 1 ? 'cycle' : 'cycles'} (including any archived cycle snapshots). Your logged focus sessions stay intact.`);
  }
  return true;
}

function setSelectedGoalKind(kind) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g) return false;
  if (g.kind === kind) return false;
  if (isGoalTerminal(g)) {
    showToast('Restore this item before changing between Goal and Track.');
    return false;
  }
  if (!confirmKindSwitchLoss(g, kind)) return false;
  const goalId = g.id;
  const changedIds = [goalId];
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt) return;
    const now = Date.now();
    const prevStatus = new Map(state.goals.map((item) => [item.id, `${item.kind}:${item.status}`]));
    const prevContextId = state.activeGoalContextId;
    tgt.kind = kind;
    tgt.updatedAt = now;
    const norm = sanitizeGoals(state.goals, state.primaryGoalId, state.activeTrackIds, state.activeGoalContextId);
    state.goals = norm.goals;
    state.primaryGoalId = norm.primaryGoalId;
    state.activeTrackIds = norm.activeTrackIds;
    state.activeGoalContextId = norm.activeGoalContextId;
    if (state.activeGoalContextId !== prevContextId) {
      const nextCtxGoal = findGoalById(state.activeGoalContextId);
      if (nextCtxGoal) syncActiveDomainPosture(nextCtxGoal);
    }
    for (const item of state.goals) {
      if (prevStatus.get(item.id) !== `${item.kind}:${item.status}`) {
        item.updatedAt = now;
        if (!changedIds.includes(item.id)) changedIds.push(item.id);
      }
    }
  }, { meta: true, goalIds: changedIds, immediate: true })) return false;
  const clearedStage = clearStagedPlannedBlock(state.activeGoalContextId, state.activeDomainId);
  syncActiveFocusContext();
  resetGmSubpanels();
  renderGoalManager(false);
  renderGoalStrip();
  if (clearedStage) renderClockTick();
  renderStageChrome();
  renderDomainAndIntent();
  renderGuardrails();
  renderNotesDrawer();
  renderSessionLog();
  invalidateViews(['plan', 'insights']);
  return true;
}

function saveSelectedGoalDetails() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g) return false;
  const goalId = g.id;
  const name = byId('gm-edit-name').value.trim().slice(0, 48);
  if (!name) { showToast('Name cannot be empty.'); byId('gm-edit-name').focus(); return false; }
  const rawStart = byId('gm-edit-start-date').value;
  const startDate = parseIsoDate(rawStart) ? rawStart : '';
  const rawDate = byId('gm-edit-date').value;
  const rawTarget = parseIsoDate(rawDate) ? rawDate : '';
  const targetDate = (startDate && rawTarget && rawTarget < startDate) ? startDate : rawTarget;
  const tentative = byId('gm-edit-tentative').value.trim().slice(0, 40);
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt) return;
    tgt.name = name;
    tgt.startDate = startDate;
    tgt.targetDate = targetDate;
    tgt.tentative = tentative;
    tgt.updatedAt = Date.now();
  }, { meta: false, goalId, immediate: true })) return false;
  renderGoalManager();
  renderGoalStrip();
  renderStageChrome();
  renderSessionLog();
  invalidateViews(['plan', 'insights']);
  showToast('Saved details.');
  return true;
}

function archiveSelectedGoal() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.id === state.activeGoalContextId || isGoalTerminal(g)) return false;
  const goalId = g.id;
  const wasActive = g.status === 'active';
  gm.confirmDeleteId = null;
  resetGmSubpanels();
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (tgt && tgt.id !== state.activeGoalContextId && !isGoalTerminal(tgt)) {
      const now = Date.now();
      tgt.status = 'retired';
      tgt.pauseState = null;
      tgt.closedAt = now;
      tgt.updatedAt = now;
      if (state.primaryGoalId === goalId) state.primaryGoalId = null;
      if (Array.isArray(state.activeTrackIds) && state.activeTrackIds.includes(goalId)) {
        state.activeTrackIds = state.activeTrackIds.filter((id) => id !== goalId);
      }
    }
  }, { meta: wasActive, goalId, immediate: true })) return false;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan', 'insights']);
  showToast(`Retired "${g.name}".`);
  return true;
}

function confirmClearCompletedSnapshot(goal) {
  if (!goal || goal.status !== 'completed' || !goal.pattaSnapshot) return true;
  if (typeof window.confirm !== 'function') return true;
  return window.confirm(`Re-open "${goal.name}"?\n\nThis clears its frozen Completion Summary Plate and closing reflection. Your logged focus sessions remain intact.`);
}

function restoreSelectedGoal() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || !isGoalTerminal(g)) return false;
  if (!confirmClearCompletedSnapshot(g)) return false;
  const goalId = g.id;
  gm.confirmDeleteId = null;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (tgt && isGoalTerminal(tgt)) {
      tgt.status = 'paused';
      tgt.closedAt = null;
      tgt.pattaSnapshot = null;
      tgt.updatedAt = Date.now();
    }
  }, { meta: false, goalId, immediate: true })) return false;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan', 'insights']);
  showToast(`Restored "${g.name}" to Paused.`);
  return true;
}

function toggleCompanionTrack(goalId) {
  if (!ensureWritable()) return false;
  const g = findGoalById(goalId);
  if (!g || g.kind !== 'track' || isGoalTerminal(g) || g.id === state.activeGoalContextId) return false;
  const dirtyGoalIds = [g.id];
  const wasActive = g.status === 'active';
  let evictedName = '';
  const ok = storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || tgt.kind !== 'track' || isGoalTerminal(tgt)) return;
    const now = Date.now();
    if (wasActive) {
      tgt.status = 'paused';
      tgt.updatedAt = now;
      state.activeTrackIds = (state.activeTrackIds || []).filter((id) => id !== goalId);
    } else {
      const prevActiveIds = new Set(state.activeTrackIds || []);
      applyGoalActivationInState(tgt, now, dirtyGoalIds);
      for (const oldId of prevActiveIds) {
        if (!state.activeTrackIds.includes(oldId)) evictedName = findGoalById(oldId)?.name || '';
      }
    }
  }, { meta: true, goalIds: dirtyGoalIds, immediate: true });
  if (!ok) return false;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan', 'insights']);
  if (wasActive) showToast(`Removed "${g.name}" from active companions (Paused).`);
  else showToast(evictedName
    ? `Added "${g.name}" as Companion Track (paused "${evictedName}" — max ${MAX_ACTIVE_TRACKS}).`
    : `Added "${g.name}" as Companion Track.`);
  return true;
}

function toggleGoalPausePanel() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || isGoalTerminal(g)) return false;
  gm.pauseOpen = !gm.pauseOpen;
  gm.completeOpen = false;
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  gm.closingCycleId = null;
  if (gm.pauseOpen) {
    byId('gm-pause-resume-date').value = g.pauseState?.resumeDate || '';
    byId('gm-pause-note').value = g.pauseState?.note || '';
  }
  renderGoalManager(false);
  if (gm.pauseOpen) byId('gm-pause-resume-date')?.focus();
  return true;
}

function applyGoalActivationInState(target, now, dirtyGoalIds) {
  target.status = 'active';
  target.pauseState = null;
  target.closedAt = null;
  target.pattaSnapshot = null;
  target.updatedAt = now;
  if (!dirtyGoalIds.includes(target.id)) dirtyGoalIds.push(target.id);

  if (target.kind === 'goal') {
    for (const g of state.goals) {
      if (g.kind === 'goal' && g.id !== target.id && g.status === 'active') {
        g.status = 'paused';
        g.updatedAt = now;
        if (!dirtyGoalIds.includes(g.id)) dirtyGoalIds.push(g.id);
      }
    }
    state.primaryGoalId = target.id;
  } else {
    const peers = (state.activeTrackIds || []).filter((id) => id !== target.id && findGoalById(id)?.status === 'active');
    peers.sort((a, b) => (a === state.activeGoalContextId ? -1 : (b === state.activeGoalContextId ? 1 : 0)));
    const nextTracks = [target.id, ...peers];
    while (nextTracks.length > MAX_ACTIVE_TRACKS) {
      const evictedId = nextTracks.pop();
      const evicted = findGoalById(evictedId);
      if (evicted && evicted.status === 'active') {
        evicted.status = 'paused';
        evicted.updatedAt = now;
        if (!dirtyGoalIds.includes(evicted.id)) dirtyGoalIds.push(evicted.id);
      }
    }
    state.activeTrackIds = nextTracks;
  }
}

function findGoalContextFallback(leavingId) {
  return state.goals.find((item) => item.id !== leavingId && item.status === 'active')
    || state.goals.find((item) => item.id !== leavingId && !isGoalTerminal(item))
    || null;
}

function handoffActiveGoalContextInState(fallbackId, now, dirtyGoalIds) {
  const fb = fallbackId ? findGoalById(fallbackId) : null;
  if (!fb) return;
  if (fb.status !== 'active') applyGoalActivationInState(fb, now, dirtyGoalIds);
  state.activeGoalContextId = fb.id;
  const nextDom = getActiveDomains(fb)[0];
  if (nextDom) {
    state.activeDomainId = nextDom.id;
    state.posture = nextDom.defaultPosture;
  }
}

function renderAfterGoalLifecycleChange(wasContext) {
  if (wasContext) {
    const clearedStage = clearStagedPlannedBlock(state.activeGoalContextId, state.activeDomainId);
    syncActiveFocusContext();
    if (clearedStage) renderClockTick();
  }
  renderGoalManager(false);
  renderGoalStrip();
  renderStageChrome();
  renderDomainAndIntent();
  renderGuardrails();
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
}

function pauseSelectedGoal(resumeDateOverride = null, noteOverride = null) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || isGoalTerminal(g)) return false;
  const isContext = g.id === state.activeGoalContextId;
  const fallback = isContext ? findGoalContextFallback(g.id) : null;
  if (isContext && !fallback) {
    showToast('Keep at least one active or planned Goal/Track before pausing this item.');
    return false;
  }
  const rawResume = resumeDateOverride !== null ? resumeDateOverride : byId('gm-pause-resume-date').value;
  const resumeDate = parseIsoDate(rawResume) ? String(rawResume) : '';
  const rawNote = noteOverride !== null ? noteOverride : byId('gm-pause-note').value;
  const note = String(rawNote || '').trim().slice(0, 160);
  const goalId = g.id;
  const dirtyGoalIds = [goalId];
  const needsMeta = isContext || g.status === 'active';
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || isGoalTerminal(tgt)) return;
    const now = Date.now();
    tgt.status = 'paused';
    tgt.pauseState = { pausedAt: tgt.pauseState?.pausedAt || now, resumeDate, note };
    tgt.updatedAt = now;
    if (state.primaryGoalId === goalId) state.primaryGoalId = null;
    if (Array.isArray(state.activeTrackIds) && state.activeTrackIds.includes(goalId)) {
      state.activeTrackIds = state.activeTrackIds.filter((id) => id !== goalId);
    }
    if (isContext && fallback) handoffActiveGoalContextInState(fallback.id, now, dirtyGoalIds);
  }, { meta: needsMeta, goalIds: dirtyGoalIds, immediate: true })) return false;

  gm.pauseOpen = false;
  renderAfterGoalLifecycleChange(isContext);
  showToast(resumeDate ? `Paused "${g.name}" (resume ${formatDateNice(resumeDate, false)}).` : `Paused "${g.name}".`);
  return true;
}

function setSelectedGoalPlanned() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.status !== 'paused') return false;
  const goalId = g.id;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || tgt.status !== 'paused') return;
    tgt.status = 'planned';
    tgt.pauseState = null;
    tgt.updatedAt = Date.now();
  }, { meta: false, goalId, immediate: true })) return false;
  gm.pauseOpen = false;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan', 'insights']);
  showToast(`Moved "${g.name}" to Planned.`);
  return true;
}

function toggleGoalCompletePanel() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  gm.completeOpen = !gm.completeOpen;
  gm.pauseOpen = false;
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  gm.closingCycleId = null;
  if (gm.completeOpen) byId('gm-complete-reflection').value = '';
  renderGoalManager(false);
  if (gm.completeOpen) byId('gm-complete-reflection')?.focus();
  return true;
}

function completeSelectedGoal(reflectionOverride = null) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const isContext = g.id === state.activeGoalContextId;
  const fallback = isContext ? findGoalContextFallback(g.id) : null;
  if (isContext && !fallback) {
    showToast('Create or restore another Goal/Track before completing your only open focus.');
    return false;
  }
  const reflection = String(reflectionOverride !== null ? reflectionOverride : byId('gm-complete-reflection').value).trim().slice(0, 500);
  const stats = computeGoalCompletionStats(state, g);
  const goalId = g.id;
  const dirtyGoalIds = [goalId];
  const needsMeta = isContext || g.status === 'active';

  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || tgt.kind !== 'goal' || isGoalTerminal(tgt)) return;
    const now = Date.now();
    tgt.status = 'completed';
    tgt.pauseState = null;
    tgt.closedAt = now;
    tgt.updatedAt = now;
    tgt.pattaSnapshot = {
      closedAt: now,
      totalMinutes: stats.totalMinutes,
      totalBlocks: stats.totalBlocks,
      activeDays: stats.activeDays,
      peakHour: stats.peakHour,
      topDomains: stats.topDomains.map((d) => ({ ...d })),
      reflection
    };
    if (state.primaryGoalId === goalId) state.primaryGoalId = null;
    if (isContext && fallback) handoffActiveGoalContextInState(fallback.id, now, dirtyGoalIds);
  }, { meta: needsMeta, goalIds: dirtyGoalIds, immediate: true })) return false;

  gm.completeOpen = false;
  gm.confirmDeleteId = null;
  renderAfterGoalLifecycleChange(isContext);
  showToast(`Completed "${g.name}" — summary plate saved.`);
  return true;
}

function openGoalPhaseEditor(phaseId = null) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const phases = Array.isArray(g.phases) ? g.phases : [];
  if (!phaseId && phases.length >= MAX_PHASES_PER_GOAL) {
    showToast(`Limit of ${MAX_PHASES_PER_GOAL} phases per Goal reached.`);
    return false;
  }
  gm.pauseOpen = false;
  gm.completeOpen = false;
  gm.phaseFormOpen = true;
  if (phaseId) {
    const existing = phases.find((p) => p.id === phaseId);
    if (existing) {
      gm.editingPhaseId = existing.id;
      byId('gm-phase-name').value = existing.name;
      byId('gm-phase-start').value = existing.startDate || '';
      byId('gm-phase-end').value = existing.endDate || '';
      byId('gm-phase-note').value = existing.focusNote || '';
      renderGoalManager(false);
      byId('gm-phase-name')?.focus();
      return true;
    }
  }
  gm.editingPhaseId = null;
  byId('gm-phase-name').value = '';
  byId('gm-phase-start').value = '';
  byId('gm-phase-end').value = '';
  byId('gm-phase-note').value = '';
  renderGoalManager(false);
  byId('gm-phase-name')?.focus();
  return true;
}

function closeGoalPhaseEditor() {
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  renderGoalManager(false);
}

function saveGoalPhase() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const name = byId('gm-phase-name').value.trim().slice(0, 48);
  if (!name) {
    showToast('Enter a phase name.');
    byId('gm-phase-name').focus();
    return false;
  }
  const rawStart = byId('gm-phase-start').value;
  const startDate = parseIsoDate(rawStart) ? String(rawStart) : '';
  const rawEnd = byId('gm-phase-end').value;
  const validEnd = parseIsoDate(rawEnd) ? String(rawEnd) : '';
  const endDate = (startDate && validEnd && validEnd < startDate) ? startDate : validEnd;
  const focusNote = byId('gm-phase-note').value.trim().slice(0, 160);
  const editId = gm.editingPhaseId;
  const goalId = g.id;

  if (!editId && (g.phases?.length || 0) >= MAX_PHASES_PER_GOAL) {
    showToast(`Limit of ${MAX_PHASES_PER_GOAL} phases per Goal reached.`);
    return false;
  }

  let saved = false;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || tgt.kind !== 'goal') return;
    tgt.phases ||= [];
    if (editId) {
      const existing = tgt.phases.find((p) => p.id === editId);
      if (existing) {
        existing.name = name;
        existing.startDate = startDate;
        existing.endDate = endDate;
        existing.focusNote = focusNote;
        saved = true;
      }
    } else if (tgt.phases.length < MAX_PHASES_PER_GOAL) {
      tgt.phases.push({ id: makeId('phs'), name, startDate, endDate, focusNote });
      saved = true;
    }
    if (saved) {
      const dated = tgt.phases.filter((p) => Boolean(p.startDate)).sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.endDate || '').localeCompare(b.endDate || ''));
      const undated = tgt.phases.filter((p) => !p.startDate);
      tgt.phases = [...dated, ...undated];
      tgt.updatedAt = Date.now();
    }
  }, { meta: false, goalId, immediate: true }) || !saved) return false;

  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan']);
  showToast(editId ? `Updated phase "${name}".` : `Added phase "${name}".`);
  return true;
}

function openTrackCycleEditor(cycleId = null) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return false;
  const cycles = Array.isArray(g.cycles) ? g.cycles : [];
  if (!cycleId && cycles.length >= MAX_CYCLES_PER_TRACK) {
    showToast(`Limit of ${MAX_CYCLES_PER_TRACK} cycles per Track reached.`);
    return false;
  }
  resetGmSubpanels();
  gm.cycleFormOpen = true;
  if (cycleId) {
    const existing = cycles.find((cy) => cy.id === cycleId && cy.status === 'active');
    if (!existing) {
      gm.cycleFormOpen = false;
      showToast('Closed cycles keep a frozen snapshot and cannot be edited.');
      return false;
    }
    gm.editingCycleId = existing.id;
    byId('gm-cycle-name').value = existing.name;
    byId('gm-cycle-start').value = existing.startDate || '';
    byId('gm-cycle-end').value = existing.endDate || '';
    byId('gm-cycle-target-days').value = String(existing.weeklyTargetDays || 4);
    byId('gm-cycle-target-blocks').value = String(existing.weeklyTargetBlocks || 12);
  } else {
    gm.editingCycleId = null;
    byId('gm-cycle-name').value = '';
    byId('gm-cycle-start').value = activeDateKey;
    byId('gm-cycle-end').value = '';
    byId('gm-cycle-target-days').value = '4';
    byId('gm-cycle-target-blocks').value = '12';
  }
  renderGoalManager(false);
  byId('gm-cycle-name')?.focus();
  return true;
}

function closeTrackCycleEditor() {
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  renderGoalManager(false);
}

function saveTrackCycle() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return false;
  const name = byId('gm-cycle-name').value.trim().slice(0, 48);
  if (!name) {
    showToast('Enter a cycle name.');
    byId('gm-cycle-name').focus();
    return false;
  }
  const rawStart = byId('gm-cycle-start').value;
  const startDate = parseIsoDate(rawStart) ? String(rawStart) : '';
  const rawEnd = byId('gm-cycle-end').value;
  const validEnd = parseIsoDate(rawEnd) ? String(rawEnd) : '';
  const endDate = (startDate && validEnd && validEnd < startDate) ? startDate : validEnd;
  const weeklyTargetDays = clampInt(byId('gm-cycle-target-days').value, 1, 7, 4);
  const weeklyTargetBlocks = clampInt(byId('gm-cycle-target-blocks').value, 1, 112, 12);
  const editId = gm.editingCycleId;
  const goalId = g.id;
  if (!editId && (g.cycles?.length || 0) >= MAX_CYCLES_PER_TRACK) {
    showToast(`Limit of ${MAX_CYCLES_PER_TRACK} cycles per Track reached.`);
    return false;
  }
  let saved = false;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || tgt.kind !== 'track') return;
    tgt.cycles ||= [];
    if (editId) {
      const existing = tgt.cycles.find((cy) => cy.id === editId && cy.status === 'active');
      if (existing) {
        existing.name = name;
        existing.startDate = startDate;
        existing.endDate = endDate;
        existing.weeklyTargetDays = weeklyTargetDays;
        existing.weeklyTargetBlocks = weeklyTargetBlocks;
        saved = true;
      }
    } else if (tgt.cycles.length < MAX_CYCLES_PER_TRACK) {
      tgt.cycles.push({ id: makeId('cyc'), name, startDate, endDate, weeklyTargetDays, weeklyTargetBlocks, status: 'active', pattaSnapshot: null });
      saved = true;
    }
    if (saved) {
      const dated = tgt.cycles.filter((c) => Boolean(c.startDate)).sort((a, b) => a.startDate.localeCompare(b.startDate));
      const undated = tgt.cycles.filter((c) => !c.startDate);
      tgt.cycles = [...dated, ...undated];
      tgt.updatedAt = Date.now();
    }
  }, { meta: false, goalId, immediate: true }) || !saved) return false;
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan']);
  showToast(editId ? `Updated cycle "${name}".` : `Added cycle "${name}".`);
  return true;
}

function openCloseTrackCyclePanel(cycleId) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return false;
  const cy = (g.cycles || []).find((item) => item.id === cycleId && item.status === 'active');
  if (!cy) return false;
  resetGmSubpanels();
  gm.closingCycleId = cy.id;
  byId('gm-cycle-close-reflection').value = '';
  renderGoalManager(false);
  byId('gm-cycle-close-reflection')?.focus();
  return true;
}

function closeTrackCycle(cycleId, reflectionOverride = null) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return false;
  const cy = (g.cycles || []).find((item) => item.id === cycleId && item.status === 'active');
  if (!cy) return false;
  const reflection = String(reflectionOverride !== null ? reflectionOverride : byId('gm-cycle-close-reflection').value).trim().slice(0, 500);
  const stats = computeCycleStats(state, g, cy, activeDateKey);
  const goalId = g.id;
  let closedName = '';
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    const tgtCy = tgt?.cycles?.find((item) => item.id === cycleId && item.status === 'active');
    if (!tgtCy) return;
    const now = Date.now();
    tgtCy.status = 'closed';
    if (!tgtCy.endDate) {
      tgtCy.endDate = (tgtCy.startDate && activeDateKey < tgtCy.startDate) ? tgtCy.startDate : activeDateKey;
    }
    tgtCy.pattaSnapshot = {
      closedAt: now,
      totalMinutes: stats.totalMinutes,
      totalBlocks: stats.totalBlocks,
      activeDays: stats.activeDays,
      peakHour: stats.peakHour,
      topDomains: stats.topDomains.map((d) => ({ ...d })),
      reflection
    };
    tgt.updatedAt = now;
    closedName = tgtCy.name;
  }, { meta: false, goalId, immediate: true }) || !closedName) return false;
  gm.closingCycleId = null;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan']);
  showToast(`Closed cycle "${closedName}" — snapshot archived.`);
  return true;
}

function deleteTrackCycle(cycleId) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return false;
  const goalId = g.id;
  let removedName = '';
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || !Array.isArray(tgt.cycles)) return;
    const pos = tgt.cycles.findIndex((c) => c.id === cycleId);
    if (pos < 0) return;
    removedName = tgt.cycles.splice(pos, 1)[0].name;
    tgt.updatedAt = Date.now();
  }, { meta: false, goalId, immediate: true }) || !removedName) return false;
  if (gm.editingCycleId === cycleId) { gm.cycleFormOpen = false; gm.editingCycleId = null; }
  if (gm.closingCycleId === cycleId) gm.closingCycleId = null;
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan']);
  showToast(`Removed cycle "${removedName}".`);
  return true;
}

function deleteGoalPhase(phaseId) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const goalId = g.id;
  let removedName = '';
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt || !Array.isArray(tgt.phases)) return;
    const pos = tgt.phases.findIndex((p) => p.id === phaseId);
    if (pos < 0) return;
    removedName = tgt.phases.splice(pos, 1)[0].name;
    tgt.updatedAt = Date.now();
  }, { meta: false, goalId, immediate: true }) || !removedName) return false;

  if (gm.editingPhaseId === phaseId) { gm.phaseFormOpen = false; gm.editingPhaseId = null; }
  renderGoalManager(false);
  renderGoalStrip();
  invalidateViews(['plan']);
  showToast(`Removed phase "${removedName}".`);
  return true;
}

function deleteSelectedGoal() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || !isGoalTerminal(g) || state.goals.length <= 1) return false;
  const refStats = computeGoalCompletionStats(state, g);
  if (refStats.referencedBlocks > 0) {
    showToast(`Cannot hard-delete "${g.name}" — ${refStats.referencedBlocks} logged ${refStats.referencedBlocks === 1 ? 'block references' : 'blocks reference'} it. Keep it archived.`);
    return false;
  }
  if (gm.confirmDeleteId !== g.id) {
    gm.confirmDeleteId = g.id;
    const noteCnt = g.domains.filter((d) => state.notes[domainNoteKey(d.id)]?.body?.trim()).length
      + (state.notes[goalNoteKey(g.id)]?.body?.trim() ? 1 : 0);
    renderGoalManager(false);
    const stateWord = g.status === 'completed' ? 'completed' : 'retired';
    showToast(noteCnt > 0
      ? `Tap "Confirm Delete" again to permanently remove this ${stateWord} item and its ${noteCnt} ${noteCnt === 1 ? 'note' : 'notes'}.`
      : `Tap "Confirm Delete" again to permanently remove this ${stateWord} item.`);
    return false;
  }
  const goalId = g.id;
  const name = g.name;
  const orphanNoteKeys = [goalNoteKey(goalId), ...g.domains.map((d) => domainNoteKey(d.id))];
  const touchedCalIds = Object.values(state.calendar || {}).filter((e) => e && e.goalId === goalId).map((e) => e.id);
  gm.confirmDeleteId = null;
  if (!storage.mutate(() => {
    const now = Date.now();
    for (const cid of touchedCalIds) {
      if (state.calendar?.[cid]) { state.calendar[cid].goalId = null; state.calendar[cid].updatedAt = now; }
    }
    state.goals = state.goals.filter((item) => item.id !== goalId);
  }, { meta: false, deletedGoalId: goalId, calendarIds: touchedCalIds.length > 0 ? touchedCalIds : undefined, immediate: true })) return false;
  storage.deleteNotes(orphanNoteKeys);
  gm.selectedGoalId = getActiveGoal().id;
  renderGoalManager(true);
  renderGoalStrip();
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  showToast(`Deleted "${name}".`);
  return true;
}

function toggleDomainPosture(goalId, domId) {
  if (!ensureWritable()) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom) return false;
  const nextPosture = dom.defaultPosture === 'standing' ? 'seated' : 'standing';
  if (!storage.mutate(() => {
    const tgtGoal = findGoalById(goalId);
    const tgt = tgtGoal ? tgtGoal.domains.find((d) => d.id === domId) : null;
    if (!tgt) return;
    tgt.defaultPosture = nextPosture;
    tgtGoal.updatedAt = Date.now();
    if (goalId === state.activeGoalContextId && domId === state.activeDomainId) state.posture = nextPosture;
  }, { meta: true, goalId, immediate: true })) return false;
  if (isTimerRunning() && goalId === state.activeGoalContextId && domId === state.activeDomainId) writeLiveTimer();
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
  const wasActiveDom = goalId === state.activeGoalContextId && domId === state.activeDomainId;
  if (!storage.mutate(() => {
    const tgtGoal = findGoalById(goalId);
    const tgtDom = tgtGoal ? tgtGoal.domains.find((d) => d.id === domId) : null;
    if (!tgtGoal || !tgtDom || getActiveDomains(tgtGoal).length <= 1) return;
    tgtDom.archived = true;
    tgtGoal.updatedAt = Date.now();
    syncActiveDomainPosture(tgtGoal);
  }, { meta: true, goalId, immediate: true })) return false;
  if (wasActiveDom) syncActiveFocusContext();
  renderGoalManager(false);
  renderDomainAndIntent();
  renderStageChrome();
  renderRestView();
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  showToast(`Archived domain "${domName}".`);
  return true;
}

function restoreDomain(goalId, domId) {
  if (!ensureWritable()) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom) return false;
  const domName = dom.name;
  if (!storage.mutate(() => {
    const tgtGoal = findGoalById(goalId);
    const tgtDom = tgtGoal ? tgtGoal.domains.find((d) => d.id === domId) : null;
    if (tgtDom) { tgtDom.archived = false; tgtGoal.updatedAt = Date.now(); }
  }, { meta: false, goalId, immediate: true })) return false;
  renderGoalManager(false);
  renderDomainAndIntent();
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  showToast(`Restored domain "${domName}".`);
  return true;
}

function activateGoal(goalId, scrollIntoView = false) {
  const target = findGoalById(goalId);
  if (!target) return false;
  if (!confirmClearCompletedSnapshot(target)) return false;
  const openDomains = getActiveDomains(target);
  const nextDom = openDomains[0];
  const dirtyGoalIds = [target.id];

  if (!storage.mutate(() => {
    applyGoalActivationInState(target, Date.now(), dirtyGoalIds);
    state.activeGoalContextId = target.id;
    if (nextDom) {
      state.activeDomainId = nextDom.id;
      state.posture = nextDom.defaultPosture;
    }
  }, { meta: true, goalIds: dirtyGoalIds, immediate: true })) return false;

  const clearedStage = clearStagedPlannedBlock(target.id, nextDom?.id || null);
  syncActiveFocusContext();
  renderGoalStrip(scrollIntoView);
  if (clearedStage) renderClockTick();
  renderStageChrome();
  renderDomainAndIntent();
  renderGuardrails();
  renderRestView();
  renderNotesDrawer();
  if (focusUi.daylineComposerOpen) renderDaylineComposer();
  invalidateViews(['plan', 'insights']);
  return true;
}
