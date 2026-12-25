/* =========================================================================
 * 6D. DAYLINE SKETCHING, DRAG/RESIZE TIMING & FOCUS-LOADING ACTIONS
 * ========================================================================= */
function setDaylineMode(nextMode) {
  const clean = nextMode === 'list' ? 'list' : 'stream';
  if (focusUi.daylineMode === clean) return false;
  focusUi.daylineMode = clean;
  focusUi.daylineComposerOpen = false;
  focusUi.daylineEditId = null;
  renderSessionLog();
  return true;
}

function setDaylineComposerKind(kind) {
  const clean = kind === 'bead' ? 'bead' : 'anchored';
  if (focusUi.daylineDraftKind === clean) return false;
  focusUi.daylineDraftKind = clean;
  if (clean === 'bead' && !BLOCK_BUCKETS.includes(focusUi.daylineDraftBucket)) {
    focusUi.daylineDraftBucket = getCurrentDayBucket(Date.now(), state.config.dayCutoffMin);
  }
  renderDaylineComposer();
  return true;
}

function setPlanSketchKind(kind) {
  const clean = kind === 'bead' ? 'bead' : 'anchored';
  if (planUi.sketchDraftKind === clean) return false;
  planUi.sketchDraftKind = clean;
  if (clean === 'bead' && !BLOCK_BUCKETS.includes(planUi.sketchDraftBucket)) {
    planUi.sketchDraftBucket = 'anytime';
  }
  renderPlanEditors(getPlanSelectedKey());
  return true;
}

function openDaylineComposer(startMin = null, editBlockId = null, initialKind = null) {
  if (!ensureWritable()) return false;
  const key = getActiveDateKey();
  if (editBlockId) {
    if (isBlockLiveActive(editBlockId)) {
      showToast('Finish or reset the active timer before editing this block.');
      return false;
    }
    const blk = (state.days[key]?.blocks || []).find((b) => b.id === editBlockId && (b.state === 'anchored' || b.state === 'bead'));
    if (!blk) return false;
    focusUi.daylineMode = 'stream';
    focusUi.daylineComposerOpen = true;
    focusUi.daylineEditId = blk.id;
    focusUi.daylineDraftKind = blk.state === 'bead' ? 'bead' : 'anchored';
    focusUi.daylineDraftBucket = BLOCK_BUCKETS.includes(blk.bucket) ? blk.bucket : getCurrentDayBucket(Date.now(), state.config.dayCutoffMin);
    focusUi.daylineDraftStartMin = Number.isInteger(blk.plannedStartMin) ? blk.plannedStartMin : getDefaultSketchStartMin();
    focusUi.daylineDraftMin = clampInt(blk.plannedMin, 5, 180, 25);
    byId('dl-intent-input').value = blk.intent || '';
    renderSessionLog();
    byId(blk.state === 'bead' ? 'dl-bucket-select' : 'dl-start-time')?.focus();
    return true;
  }
  focusUi.daylineMode = 'stream';
  focusUi.daylineComposerOpen = true;
  focusUi.daylineEditId = null;
  const fallbackStart = getDefaultSketchStartMin();
  focusUi.daylineDraftKind = initialKind === 'bead' ? 'bead' : 'anchored';
  focusUi.daylineDraftBucket = getCurrentDayBucket(Date.now(), state.config.dayCutoffMin);
  focusUi.daylineDraftStartMin = Number.isInteger(startMin) ? clampInt(startMin, 0, 1435, fallbackStart) : fallbackStart;
  focusUi.daylineDraftMin = clampInt(state.config.focusMin, 5, 180, 25);
  byId('dl-intent-input').value = '';
  renderSessionLog();
  byId('dl-intent-input')?.focus();
  return true;
}

function closeDaylineComposer() {
  resetFocusDaylineComposer();
  renderTodayDayline();
}

function upsertPlannedBlock({ dateKey, kindMode = 'anchored', bucket = 'anytime', startRaw, durRaw, intentRaw, editId = null, startFocusId = null, durFocusId = null }) {
  const isBead = kindMode === 'bead';
  let snappedStart = null;
  if (!isBead) {
    const parsedStart = parseClockToMin(startRaw);
    if (parsedStart === null) {
      showToast('Enter a valid start time (HH:MM).');
      if (startFocusId) byId(startFocusId)?.focus();
      return null;
    }
    snappedStart = clampInt(Math.round(parsedStart / 5) * 5, 0, 1435, parsedStart);
  }
  const cleanBucket = isBead ? (BLOCK_BUCKETS.includes(bucket) ? bucket : 'anytime') : null;
  const rawDur = Number(durRaw);
  if (!Number.isFinite(rawDur) || rawDur < 5 || rawDur > 180) {
    showToast('Enter a duration between 5 and 180 minutes.');
    if (durFocusId) byId(durFocusId)?.focus();
    return null;
  }
  const durMin = clampInt(Math.round(rawDur / 5) * 5, 5, 180, 25);
  if (!editId && (state.days[dateKey]?.blocks?.length || 0) >= MAX_BLOCKS_PER_DAY) {
    showToast(`Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached.`);
    return null;
  }
  const intent = String(intentRaw || '').trim().slice(0, 100);
  const goal = getActiveGoal();
  const dom = getActiveDomain();
  let savedId = null;
  const ok = storage.mutateDay(dateKey, () => {
    const day = ensureDay(state, dateKey);
    if (editId) {
      const existing = day.blocks.find((b) => b.id === editId && (b.state === 'anchored' || b.state === 'bead'));
      if (existing) {
        existing.state = isBead ? 'bead' : 'anchored';
        existing.bucket = cleanBucket;
        existing.plannedStartMin = snappedStart;
        existing.plannedMin = durMin;
        existing.intent = intent;
        savedId = existing.id;
        return;
      }
    }
    if (day.blocks.length >= MAX_BLOCKS_PER_DAY) return;
    const blk = {
      id: makeId('blk'), kind: 'focus', state: isBead ? 'bead' : 'anchored',
      goalId: goal.id, domainId: dom.id, intent, posture: state.local.posture,
      bucket: cleanBucket, plannedStartMin: snappedStart, plannedMin: durMin,
      startAt: null, endAt: null, actualMin: null,
      source: null, rating: null, ref: null
    };
    day.blocks.push(blk);
    savedId = blk.id;
  }, { immediate: true });
  if (ok && savedId && editId && dateKey === activeDateKey && isTimerIdle() && !isRecoveryMode() && timer.activeBlockId === savedId) {
    const durSynced = syncStagedPlannedBlockDuration(savedId, durMin);
    let intentChanged = false;
    if (state.local.intentText !== intent) {
      storage.mutateLocal(() => { state.local.intentText = intent; });
      intentChanged = true;
    }
    if (intentChanged || durSynced) {
      syncFocusIfActive(() => {
        if (intentChanged) renderDomainAndIntent();
        if (durSynced) { renderStageChrome(); renderClockTick(); }
      });
    }
  }
  return (ok && savedId) ? { savedId, isBead, bucket: cleanBucket, snappedStart, durMin } : null;
}

function deletePlannedBlock(dateKey, blockId) {
  if (dateKey === activeDateKey && isBlockLiveActive(blockId)) {
    showToast('Finish or reset the active timer before removing this block.');
    return false;
  }
  let removed = false;
  const ok = storage.mutateDay(dateKey, () => {
    const day = state.days[dateKey];
    if (!day) return;
    const pos = day.blocks.findIndex((b) => b.id === blockId && (b.state === 'anchored' || b.state === 'bead'));
    if (pos < 0) return;
    day.blocks.splice(pos, 1);
    removed = true;
  }, { immediate: true });
  if (!ok || !removed) return false;
  if (dateKey === activeDateKey && timer.activeBlockId === blockId) {
    if (isTimerIdle() && !isRecoveryMode()) {
      clearStagedPlannedBlock();
      syncFocusIfActive(() => { renderStageChrome(); renderClockTick(); });
    } else {
      setTimerActiveBlock(null);
    }
  }
  if (focusUi.daylineSelectedId === blockId) focusUi.daylineSelectedId = null;
  if (focusUi.daylineEditId === blockId) { focusUi.daylineComposerOpen = false; focusUi.daylineEditId = null; }
  if (planUi.selectedBlockId === blockId) planUi.selectedBlockId = null;
  return true;
}

function pinUnscheduledBlock(dateKey, blockId, explicitStartMin = null) {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  if (key === activeDateKey && isBlockLiveActive(blockId)) {
    showToast('Finish or reset the active timer before pinning this block.');
    return false;
  }
  const curBlk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'bead');
  if (!curBlk) return false;
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const bucketDefault = BLOCK_BUCKET_META[curBlk.bucket]?.defaultStartMin;
  const pinnedStart = Number.isInteger(explicitStartMin)
    ? clampInt(Math.round(explicitStartMin / 5) * 5, 0, 1435, getDefaultSketchStartMin(cut))
    : (Number.isInteger(bucketDefault) ? bucketDefault : (key === activeDateKey ? getDefaultSketchStartMin(cut) : 540));
  const ok = storage.mutateDay(key, () => {
    const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'bead');
    if (!blk) return;
    blk.state = 'anchored';
    blk.bucket = null;
    blk.plannedStartMin = pinnedStart;
  }, { immediate: true });
  if (!ok) return false;
  if (key === activeDateKey) focusUi.daylineSelectedId = blockId;
  if (shellUi.activeView === 'plan') planUi.selectedBlockId = blockId;
  invalidateViews(key < activeDateKey ? ['focus', 'plan', 'insights'] : ['focus', 'plan']);
  showToast(`Pinned to ${formatPlannedStartLabel(pinnedStart, cut)}.`);
  return true;
}

function removeRestBlock(dateKey, blockId) {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  let removed = false;
  const ok = storage.mutateDay(key, () => {
    const day = state.days[key];
    if (!day) return;
    const pos = day.blocks.findIndex((b) => b.id === blockId && b.kind === 'rest' && b.state === 'inscribed');
    if (pos < 0) return;
    day.blocks.splice(pos, 1);
    removed = true;
  }, { immediate: true });
  if (!ok || !removed) return false;
  if (focusUi.daylineSelectedId === blockId) focusUi.daylineSelectedId = null;
  if (planUi.selectedBlockId === blockId) planUi.selectedBlockId = null;
  invalidateViews(['focus', 'plan', 'insights']);
  showToast('Removed rest spacer.');
  return true;
}

function saveDaylineSketch() {
  if (!ensureWritable()) return false;
  const key = getActiveDateKey();
  const editId = focusUi.daylineEditId;
  const isBead = focusUi.daylineDraftKind === 'bead';
  const bucket = byId('dl-bucket-select')?.value || focusUi.daylineDraftBucket || 'anytime';
  const res = upsertPlannedBlock({
    dateKey: key,
    kindMode: isBead ? 'bead' : 'anchored',
    bucket,
    startRaw: byId('dl-start-time').value,
    durRaw: byId('dl-duration-min').value,
    intentRaw: byId('dl-intent-input').value,
    editId,
    startFocusId: 'dl-start-time',
    durFocusId: 'dl-duration-min'
  });
  if (!res) return false;
  focusUi.daylineComposerOpen = false;
  focusUi.daylineEditId = null;
  focusUi.daylineDraftKind = 'anchored';
  focusUi.daylineSelectedId = res.savedId;
  renderSessionLog();
  renderFloorAndStats();
  invalidateViews(['plan']);
  showToast(res.isBead
    ? (editId ? `Updated unscheduled item (${getBucketLabel(res.bucket)}).` : `Added ${res.durMin}m unscheduled item (${getBucketLabel(res.bucket)}).`)
    : (editId ? `Updated planned block (${formatPlannedStartLabel(res.snappedStart)}).` : `Planned ${res.durMin}m at ${formatPlannedStartLabel(res.snappedStart)}.`));
  return true;
}

function updatePlannedBlockTiming(dateKey, blockId, field, rawVal) {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  if (key === activeDateKey && isBlockLiveActive(blockId)) {
    showToast(field === 'plannedMin' ? 'Cannot resize a block while its timer is active.' : 'Cannot move a block while its timer is active.');
    return false;
  }
  let snapped = null;
  if (field === 'plannedMin') {
    snapped = clampInt(Math.round(Number(rawVal) / 5) * 5, 5, 180, null);
  } else {
    const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
    const numVal = Number(rawVal);
    if (!Number.isFinite(numVal)) return false;
    const minL = cut;
    const maxL = 1440 + cut - 5;
    const clampedL = clampInt(Math.round(numVal / 5) * 5, minL, maxL, null);
    snapped = clampedL === null ? null : fromLogicalDayMin(clampedL);
  }
  if (snapped === null) return false;
  let changed = false;
  const ok = storage.mutateDay(key, () => {
    const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'anchored');
    if (!blk || blk[field] === snapped) return;
    blk[field] = snapped;
    changed = true;
  }, { immediate: true });
  if (ok && changed && field === 'plannedMin' && key === activeDateKey && syncStagedPlannedBlockDuration(blockId, snapped)) {
    syncFocusIfActive(() => { renderStageChrome(); renderClockTick(); });
  }
  return Boolean(ok && changed);
}

function movePlannedBlock(blockId, newStartMin) {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedStartMin', newStartMin)) return false;
  syncFocusIfActive(renderSessionLog);
  invalidateViews(['plan']);
  return true;
}

function resizePlannedBlock(blockId, newPlannedMin) {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedMin', newPlannedMin)) return false;
  syncFocusIfActive(renderSessionLog);
  invalidateViews(['plan']);
  return true;
}

function movePlanDateBlock(dateKey, blockId, newStartMin) {
  if (!updatePlannedBlockTiming(dateKey, blockId, 'plannedStartMin', newStartMin)) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  invalidateViews(key < activeDateKey ? ['plan', 'focus', 'insights'] : ['plan', 'focus']);
  return true;
}

function resizePlanDateBlock(dateKey, blockId, newPlannedMin) {
  if (!updatePlannedBlockTiming(dateKey, blockId, 'plannedMin', newPlannedMin)) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  invalidateViews(key < activeDateKey ? ['plan', 'focus', 'insights'] : ['plan', 'focus']);
  return true;
}

function nudgePlannedBlock(blockId, deltaMin) {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'anchored');
  if (!blk || !Number.isInteger(blk.plannedStartMin)) return false;
  const logical = toLogicalDayMin(blk.plannedStartMin, state.config.dayCutoffMin);
  return movePlannedBlock(blockId, logical + Number(deltaMin || 0));
}

function shiftPassedSketchForward(blockId) {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'anchored');
  if (!blk) return false;
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const maxL = 1440 + cut - 5;
  const nextSlot = Math.min(maxL, Math.ceil(getNowLocalMin(Date.now(), cut) / 5) * 5);
  const curLogical = Number.isInteger(blk.plannedStartMin) ? toLogicalDayMin(blk.plannedStartMin, cut) : -1;
  const targetLogical = (curLogical >= nextSlot) ? Math.min(maxL, curLogical + 30) : nextSlot;
  const ok = movePlannedBlock(blockId, targetLogical);
  if (ok) showToast(`Shifted forward to ${formatLogicalClock(targetLogical, targetLogical >= 1440)}.`);
  return ok;
}

function removePlannedBlock(blockId) {
  if (!ensureWritable()) return false;
  if (!deletePlannedBlock(getActiveDateKey(), blockId)) return false;
  renderSessionLog();
  invalidateViews(['plan']);
  showToast('Removed planned sketch.');
  return true;
}

function loadPlannedBlockIntoFocus(blockId, opts = {}) {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && (b.state === 'anchored' || b.state === 'bead'));
  if (!blk || !ensureWritable()) return false;
  if (!isTimerIdle() || isRecoveryMode()) {
    showToast('Finish or reset the active timer before loading another planned block.');
    return false;
  }
  const rawGoal = findGoalById(blk.goalId);
  const goal = (rawGoal && !isGoalTerminal(rawGoal)) ? rawGoal : getActiveGoal();
  const rawDom = findDomainById(goal.id, blk.domainId);
  const dom = (rawDom && !rawDom.archived) ? rawDom : (getActiveDomains(goal)[0] || getActiveDomain());
  const prevGoalId = state.workspace.activeGoalContextId;
  const dirtyGoalIds = [];
  const ok = storage.mutateWorkspace(() => {
    if (goal.status !== 'active') applyGoalActivationInState(goal, Date.now(), dirtyGoalIds);
    state.workspace.activeGoalContextId = goal.id;
    state.workspace.activeDomainId = dom.id;
    state.local.posture = blk.posture === 'standing' ? 'standing' : 'seated';
    state.local.intentText = String(blk.intent || '').slice(0, 100);
  }, { local: true, goalIds: dirtyGoalIds, immediate: goal.status !== 'active' });
  if (!ok) return false;
  stageTimerForBlock(blk.id, blk.plannedMin);
  const contextOrStatusChanged = dirtyGoalIds.length > 0 || prevGoalId !== goal.id;
  if (opts?.switchToFocus && shellUi.activeView !== 'focus') {
    invalidateViews(['focus']);
    setWorkspaceView('focus');
  } else if (shellUi.activeView === 'focus') {
    renderFocusWorkspace();
  } else {
    invalidateViews(['focus']);
  }
  renderNotesDrawer();
  if (contextOrStatusChanged) invalidateViews(['plan', 'insights']);
  showToast(`Loaded ${blk.plannedMin}m planned block into Focus.`);
  return true;
}
