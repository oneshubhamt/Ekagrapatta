/* =========================================================================
 * 6C. GOAL / TRACK & DOMAIN LIFECYCLE ACTIONS
 * ========================================================================= */
function openGoalManager(focusAddDomain = false) {
  gm.creating = false;
  gm.selectedGoalId = getActiveGoal().id;
  gm.renamingDomainId = null;
  gm.confirmDeleteId = null;
  resetGmSubpanels();
  byId('gm-add-domain-input').value = '';
  openModal('goal-manager-modal', focusAddDomain ? '#gm-add-domain-input' : '#gm-edit-name', renderGoalManager);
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

function setSelectedGoalKind(kind) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g) return false;
  if (isGoalTerminal(g)) {
    showToast('Restore this item before changing between Goal and Track.');
    return false;
  }
  const goalId = g.id;
  const changedIds = [goalId];
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt) return;
    const now = Date.now();
    const prevStatus = new Map(state.goals.map((item) => [item.id, `${item.kind}:${item.status}`]));
    tgt.kind = kind;
    tgt.updatedAt = now;
    const norm = sanitizeGoals(state.goals, state.primaryGoalId, state.activeTrackIds, state.activeGoalContextId);
    state.goals = norm.goals;
    state.primaryGoalId = norm.primaryGoalId;
    state.activeTrackIds = norm.activeTrackIds;
    state.activeGoalContextId = norm.activeGoalContextId;
    for (const item of state.goals) {
      if (prevStatus.get(item.id) !== `${item.kind}:${item.status}`) {
        item.updatedAt = now;
        if (!changedIds.includes(item.id)) changedIds.push(item.id);
      }
    }
  }, { meta: true, goalIds: changedIds, immediate: true })) return false;
  resetGmSubpanels();
  renderGoalManager(false);
  renderGoalStrip();
  renderStageChrome();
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

function toggleGoalPausePanel() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || isGoalTerminal(g)) return false;
  gm.pauseOpen = !gm.pauseOpen;
  gm.completeOpen = false;
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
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
    const nextTracks = [target.id, ...(state.activeTrackIds || []).filter((id) => id !== target.id && findGoalById(id)?.status === 'active')];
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
  invalidateViews(['plan', 'insights']);
  return true;
}
