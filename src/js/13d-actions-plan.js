/* =========================================================================
 * 6D. DAYLINE SKETCHING, PLAN VIEW & CALENDAR EVENT ACTIONS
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

function openDaylineComposer(startMin = null, editBlockId = null) {
  if (!ensureWritable()) return false;
  const key = getActiveDateKey();
  focusUi.daylineMode = 'stream';
  focusUi.daylineComposerOpen = true;
  if (editBlockId) {
    const blk = (!isBlockLiveActive(editBlockId)) ? (state.days[key]?.blocks || []).find((b) => b.id === editBlockId && b.state === 'anchored') : null;
    if (blk) {
      focusUi.daylineEditId = blk.id;
      focusUi.daylineDraftStartMin = Number.isInteger(blk.plannedStartMin) ? blk.plannedStartMin : 540;
      focusUi.daylineDraftMin = clampInt(blk.plannedMin, 5, 180, 25);
      byId('dl-intent-input').value = blk.intent || '';
      renderSessionLog();
      byId('dl-start-time')?.focus();
      return true;
    }
  }
  focusUi.daylineEditId = null;
  const fallbackStart = getDefaultSketchStartMin();
  focusUi.daylineDraftStartMin = Number.isInteger(startMin) ? clampInt(startMin, 0, 1435, fallbackStart) : fallbackStart;
  focusUi.daylineDraftMin = clampInt(state.focusMin, 5, 180, 25);
  byId('dl-intent-input').value = '';
  renderSessionLog();
  byId('dl-intent-input')?.focus();
  return true;
}

function closeDaylineComposer() {
  focusUi.daylineComposerOpen = false;
  focusUi.daylineEditId = null;
  focusUi.daylineDraftStartMin = null;
  focusUi.daylineDraftMin = null;
  renderTodayDayline();
}

function upsertPlannedBlock({ dateKey, startRaw, durRaw, intentRaw, editId = null, startFocusId = null, durFocusId = null }) {
  const parsedStart = parseClockToMin(startRaw);
  if (parsedStart === null) {
    showToast('Enter a valid start time (HH:MM).');
    if (startFocusId) byId(startFocusId)?.focus();
    return null;
  }
  const snappedStart = clampInt(Math.round(parsedStart / 5) * 5, 0, 1435, parsedStart);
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
  const ok = storage.mutate(() => {
    const day = ensureDay(state, dateKey);
    if (editId) {
      const existing = day.blocks.find((b) => b.id === editId && b.state === 'anchored');
      if (existing) {
        existing.plannedStartMin = snappedStart;
        existing.plannedMin = durMin;
        existing.intent = intent;
        savedId = existing.id;
        return;
      }
    }
    if (day.blocks.length >= MAX_BLOCKS_PER_DAY) return;
    const blk = {
      id: makeId('blk'), kind: 'focus', state: 'anchored',
      goalId: goal.id, domainId: dom.id, intent, posture: state.posture,
      bucket: null, plannedStartMin: snappedStart, plannedMin: durMin,
      startAt: null, endAt: null, actualMin: null, overtimeMin: 0,
      source: null, rating: null, ref: null
    };
    day.blocks.push(blk);
    savedId = blk.id;
  }, { meta: false, dayKey: dateKey, immediate: true });
  return (ok && savedId) ? { savedId, snappedStart, durMin } : null;
}

function deletePlannedBlock(dateKey, blockId) {
  if (dateKey === activeDateKey && isBlockLiveActive(blockId)) {
    showToast('Finish or reset the active timer before removing this block.');
    return false;
  }
  let removed = false;
  const ok = storage.mutate(() => {
    const day = state.days[dateKey];
    if (!day) return;
    const pos = day.blocks.findIndex((b) => b.id === blockId && b.state === 'anchored');
    if (pos < 0) return;
    day.blocks.splice(pos, 1);
    removed = true;
  }, { meta: false, dayKey: dateKey, immediate: true });
  if (!ok || !removed) return false;
  if (dateKey === activeDateKey && timer.activeBlockId === blockId) setTimerActiveBlock(null);
  if (focusUi.daylineSelectedId === blockId) focusUi.daylineSelectedId = null;
  if (focusUi.daylineEditId === blockId) { focusUi.daylineComposerOpen = false; focusUi.daylineEditId = null; }
  if (planUi.selectedBlockId === blockId) planUi.selectedBlockId = null;
  return true;
}

function saveDaylineSketch() {
  if (!ensureWritable()) return false;
  const key = getActiveDateKey();
  const editId = focusUi.daylineEditId;
  const res = upsertPlannedBlock({
    dateKey: key,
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
  focusUi.daylineSelectedId = res.savedId;
  renderSessionLog();
  renderFloorAndStats();
  invalidateViews(['plan']);
  showToast(editId ? `Updated planned block (${formatMinAsClock(res.snappedStart)}).` : `Planned ${res.durMin}m at ${formatMinAsClock(res.snappedStart)}.`);
  return true;
}

function updatePlannedBlockTiming(dateKey, blockId, field, rawVal) {
  if (!ensureWritable()) return false;
  const key = parseIsoDate(dateKey) ? dateKey : getActiveDateKey();
  if (key === activeDateKey && isBlockLiveActive(blockId)) {
    showToast(field === 'plannedMin' ? 'Cannot resize a block while its timer is active.' : 'Cannot move a block while its timer is active.');
    return false;
  }
  let snapped = null;
  if (field === 'plannedMin') {
    snapped = clampInt(Math.round(Number(rawVal) / 5) * 5, 5, 180, null);
  } else {
    const cut = sanitizeDayCutoff(state.dayCutoffMin);
    const numVal = Number(rawVal);
    if (!Number.isFinite(numVal)) return false;
    const minL = cut;
    const maxL = 1440 + cut - 5;
    const clampedL = clampInt(Math.round(numVal / 5) * 5, minL, maxL, null);
    snapped = clampedL === null ? null : fromLogicalDayMin(clampedL);
  }
  if (snapped === null) return false;
  let changed = false;
  const ok = storage.mutate(() => {
    const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'anchored');
    if (!blk || blk[field] === snapped) return;
    blk[field] = snapped;
    changed = true;
  }, { meta: false, dayKey: key, immediate: true });
  return Boolean(ok && changed);
}

function movePlannedBlock(blockId, newStartMin) {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedStartMin', newStartMin)) return false;
  renderSessionLog();
  invalidateViews(['plan']);
  return true;
}

function resizePlannedBlock(blockId, newPlannedMin) {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedMin', newPlannedMin)) return false;
  renderSessionLog();
  invalidateViews(['plan']);
  return true;
}

function movePlanDateBlock(dateKey, blockId, newStartMin) {
  if (!updatePlannedBlockTiming(dateKey, blockId, 'plannedStartMin', newStartMin)) return false;
  invalidateViews(['plan', 'focus']);
  return true;
}

function resizePlanDateBlock(dateKey, blockId, newPlannedMin) {
  if (!updatePlannedBlockTiming(dateKey, blockId, 'plannedMin', newPlannedMin)) return false;
  invalidateViews(['plan', 'focus']);
  return true;
}

function nudgePlannedBlock(blockId, deltaMin) {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'anchored');
  if (!blk || !Number.isInteger(blk.plannedStartMin)) return false;
  const logical = toLogicalDayMin(blk.plannedStartMin, state.dayCutoffMin);
  return movePlannedBlock(blockId, logical + Number(deltaMin || 0));
}

function shiftPassedSketchForward(blockId) {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'anchored');
  if (!blk) return false;
  const cut = sanitizeDayCutoff(state.dayCutoffMin);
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

function loadPlannedBlockIntoFocus(blockId) {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find((b) => b.id === blockId && b.state === 'anchored');
  if (!blk || !ensureWritable()) return false;
  if (!isTimerIdle() || isRecoveryMode()) {
    showToast('Pause or finish the active timer before loading another planned block.');
    return false;
  }
  const rawGoal = findGoalById(blk.goalId);
  const goal = (rawGoal && !isGoalTerminal(rawGoal)) ? rawGoal : getActiveGoal();
  const rawDom = findDomainById(goal.id, blk.domainId);
  const dom = (rawDom && !rawDom.archived) ? rawDom : (getActiveDomains(goal)[0] || getActiveDomain());
  const dirtyGoalIds = [];
  const ok = storage.mutate(() => {
    if (goal.status !== 'active') applyGoalActivationInState(goal, Date.now(), dirtyGoalIds);
    state.activeGoalContextId = goal.id;
    state.activeDomainId = dom.id;
    state.posture = blk.posture === 'standing' ? 'standing' : 'seated';
    state.intentText = String(blk.intent || '').slice(0, 100);
  }, { meta: true, goalIds: dirtyGoalIds.length > 0 ? dirtyGoalIds : undefined, immediate: dirtyGoalIds.length > 0 });
  if (!ok) return false;
  stageTimerForBlock(blk.id, blk.plannedMin);
  renderGoalStrip();
  renderDomainAndIntent();
  renderStageChrome();
  renderClockTick();
  renderGuardrails();
  renderNotesDrawer();
  renderSessionLog();
  if (dirtyGoalIds.length > 0) invalidateViews(['plan', 'insights']);
  showToast(`Loaded ${blk.plannedMin}m planned block into Focus.`);
  return true;
}

function resetPlanTransientUi() {
  planUi.selectedBlockId = null;
  planUi.eventFormOpen = false;
  planUi.editingEventId = null;
  planUi.sketchFormOpen = false;
  planUi.editingBlockId = null;
  planUi.sketchDraftStartMin = null;
  planUi.studioPadBeforeMin = 0;
  planUi.studioPadAfterMin = 0;
}

function expandPlanStudioWindow(edge, stepMin = 120) {
  const step = clampInt(stepMin, 60, 360, 120);
  const selectedKey = getPlanSelectedKey();
  const proj = getDayProjection(state, selectedKey);
  const ctx = buildDaylineRenderContext(selectedKey, proj, state);
  const cut = sanitizeDayCutoff(state.dayCutoffMin);
  const floorMin = Math.min(cut, ctx.win.startMin);
  const maxEnd = 1440 + cut;
  const curStart = Math.max(floorMin, ctx.win.startMin - (planUi.studioPadBeforeMin || 0));
  const curEnd = Math.min(maxEnd, ctx.win.endMin + (planUi.studioPadAfterMin || 0));

  if (edge === 'earlier') {
    if (curStart <= floorMin) return false;
    planUi.studioPadBeforeMin = Math.min(ctx.win.startMin - floorMin, (planUi.studioPadBeforeMin || 0) + step);
  } else if (edge === 'later') {
    if (curEnd >= maxEnd) return false;
    planUi.studioPadAfterMin = Math.min(maxEnd - ctx.win.endMin, (planUi.studioPadAfterMin || 0) + step);
  } else {
    return false;
  }
  if (shellUi.activeView === 'plan' && planUi.mode === 'day') renderPlanView();
  return true;
}

function renderPlanWithTransition(vtType, afterRender = null, onSettled = null) {
  if (shellUi.activeView !== 'plan') {
    shellUi.dirtyViews.add('plan');
    return;
  }
  const run = () => {
    renderPlanView();
    if (typeof afterRender === 'function') afterRender();
  };
  if (vtType) runViewTransition(run, vtType, onSettled);
  else {
    run();
    if (typeof onSettled === 'function') onSettled();
  }
}

function setPlanMode(nextMode) {
  const clean = (nextMode === 'week' || nextMode === 'day') ? nextMode : 'month';
  if (planUi.mode === clean && shellUi.activeView === 'plan') return false;
  const changed = planUi.mode !== clean;
  planUi.mode = clean;
  if (clean === 'day') planUi.cursorDateKey = getPlanSelectedKey();
  resetPlanTransientUi();
  renderPlanWithTransition(changed ? 'plan-zoom' : '');
  return true;
}

function selectPlanDate(dateKey, openStudio = false, opts = {}) {
  if (!parseIsoDate(dateKey)) return false;
  const prevMode = planUi.mode;
  const prevCursor = getPlanCursorKey();
  planUi.selectedDateKey = dateKey;
  planUi.cursorDateKey = dateKey;
  resetPlanTransientUi();
  if (openStudio) planUi.mode = 'day';
  if (opts.selectedBlockId) planUi.selectedBlockId = opts.selectedBlockId;
  const hasSketch = opts.sketchStartMin !== undefined && Number.isInteger(opts.sketchStartMin) && storage.getMode() !== 'readonly';
  if (hasSketch) {
    planUi.sketchFormOpen = true;
    planUi.sketchDraftStartMin = clampInt(opts.sketchStartMin, 0, 1435, 540);
    byId('plan-sk-duration').value = String(clampInt(state.focusMin, 5, 180, 25));
    byId('plan-sk-intent').value = '';
  }
  const zoomed = openStudio && prevMode !== 'day';
  const monthChanged = !openStudio && prevMode === 'month' && prevCursor.slice(0, 7) !== dateKey.slice(0, 7);
  const vt = zoomed ? 'plan-zoom' : (monthChanged ? (dateKey > prevCursor ? 'plan-next' : 'plan-prev') : '');
  const onSettled = hasSketch
    ? () => {
        byId('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        byId('plan-sk-intent')?.focus();
      }
    : (opts.selectedBlockId
        ? () => { byId('plan-day-inspector')?.querySelector?.('.plan-item-row.is-selected')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }
        : null);
  renderPlanWithTransition(vt, null, onSettled);
  return true;
}

function openPlanForDate(dateKey, mode = 'day') {
  const cleanKey = parseIsoDate(dateKey) ? dateKey : activeDateKey;
  planUi.selectedDateKey = cleanKey;
  planUi.cursorDateKey = cleanKey;
  planUi.mode = (mode === 'month' || mode === 'week' || mode === 'day') ? mode : 'day';
  resetPlanTransientUi();
  shellUi.dirtyViews.add('plan');
  setWorkspaceView('plan');
  return true;
}

function shiftPlanPeriod(delta) {
  const dir = delta < 0 ? -1 : 1;
  const cur = getPlanCursorKey();
  let nextKey = cur;
  if (planUi.mode === 'day') {
    nextKey = dateKeyOffset(cur, dir);
    planUi.selectedDateKey = nextKey;
  } else if (planUi.mode === 'week') {
    nextKey = dateKeyOffset(cur, dir * 7);
    planUi.selectedDateKey = nextKey;
  } else {
    const dt = parseIsoDate(cur) || new Date();
    nextKey = localDateKey(new Date(dt.getFullYear(), dt.getMonth() + dir, 1));
    planUi.selectedDateKey = nextKey.slice(0, 7) === activeDateKey.slice(0, 7) ? activeDateKey : nextKey;
  }
  planUi.cursorDateKey = nextKey;
  resetPlanTransientUi();
  renderPlanWithTransition(dir > 0 ? 'plan-next' : 'plan-prev');
  return true;
}

function jumpPlanToday() {
  const today = getActiveDateKey();
  const prevCursor = getPlanCursorKey();
  const periodChanged = planUi.mode === 'month'
    ? prevCursor.slice(0, 7) !== today.slice(0, 7)
    : (planUi.mode === 'week' ? getWeekDates(prevCursor)[0] !== getWeekDates(today)[0] : prevCursor !== today);
  planUi.cursorDateKey = today;
  planUi.selectedDateKey = today;
  resetPlanTransientUi();
  renderPlanWithTransition(periodChanged ? (today > prevCursor ? 'plan-next' : 'plan-prev') : '');
  return true;
}

function setDateDayMode(dateKey, nextMode) {
  if (!ensureWritable()) return false;
  const cleanKey = parseIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  const existing = state.days[cleanKey] || null;
  const scheduledMode = resolveDayRhythm(state, cleanKey, createEmptyDay()).mode;
  const rawReset = nextMode === 'reset' || nextMode === null;
  const requested = DAY_MODES.includes(nextMode) ? nextMode : 'standard';
  const toggleOff = !rawReset && existing?.dayMode === requested && !existing.floorPinned;
  const mode = (rawReset || toggleOff || requested === scheduledMode) ? null : requested;

  const prevMode = existing?.dayMode ?? null;
  if (prevMode === mode && !existing?.floorPinned) return false;

  const willPrune = mode === null && Boolean(existing) && isDayRecordPristine({ ...existing, dayMode: null, floorPinned: false, floorLocked: null });
  const ok = storage.mutate(() => {
    if (willPrune) {
      delete state.days[cleanKey];
      return;
    }
    const day = ensureDay(state, cleanKey);
    const hasLogged = getInscribedFocusBlocks(day).length > 0;
    day.dayMode = mode;
    day.floorPinned = false;
    day.floorLocked = null;
    if (hasLogged) {
      const r = resolveDayRhythm(state, cleanKey, day);
      day.floorLocked = { value: r.floor, unit: r.unit };
    } else if (isDayRecordPristine(day)) {
      delete state.days[cleanKey];
    }
  }, willPrune ? { meta: false, deletedDayKey: cleanKey, immediate: true } : { meta: false, dayKey: cleanKey, immediate: true });
  if (!ok) return false;
  if (cleanKey === activeDateKey) { renderFloorAndStats(); renderLedger(); }
  invalidateViews(['plan', 'insights']);
  if (mode === null) {
    showToast(`Reset ${formatDateNice(cleanKey, false)} to your scheduled rhythm.`);
  } else {
    const lbl = DAY_MODE_META[mode]?.label || 'Standard';
    showToast(`Set ${formatDateNice(cleanKey, false)} to ${lbl}.`);
  }
  return true;
}

function openCalendarEventEditor(evtId = null, dateKey = null) {
  if (!ensureWritable()) return false;
  const selKey = parseIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  const existing = evtId ? (state.calendar?.[evtId] || null) : null;
  if (!existing && Object.keys(state.calendar || {}).length >= MAX_CALENDAR_EVENTS) {
    showToast(`Calendar limit of ${MAX_CALENDAR_EVENTS} entries reached.`);
    return false;
  }
  planUi.eventFormOpen = true;
  planUi.sketchFormOpen = false;
  planUi.editingBlockId = null;
  planUi.sketchDraftStartMin = null;
  planUi.editingEventId = existing ? existing.id : null;
  byId('plan-evt-title').value = existing ? existing.title : '';
  byId('plan-evt-kind').value = existing && CALENDAR_EVENT_KINDS.includes(existing.kind) ? existing.kind : 'anchor';
  byId('plan-evt-start-date').value = existing ? existing.startDate : selKey;
  byId('plan-evt-end-date').value = existing ? (existing.endDate || existing.startDate) : selKey;
  byId('plan-evt-allday').checked = existing ? Boolean(existing.allDay) : false;
  byId('plan-evt-start-time').value = existing && !existing.allDay ? formatMinAsClock(Math.min(1439, existing.startMin)) : '10:00';
  byId('plan-evt-end-time').value = existing && !existing.allDay ? formatMinAsClock(Math.min(1439, existing.endMin)) : '11:00';
  renderPlanEditors(selKey);
  byId('plan-event-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  byId('plan-evt-title')?.focus();
  return true;
}

function closeCalendarEventEditor() {
  planUi.eventFormOpen = false;
  planUi.editingEventId = null;
  renderPlanEditors(getPlanSelectedKey());
}

function saveCalendarEvent() {
  if (!ensureWritable()) return false;
  const title = byId('plan-evt-title').value.trim().slice(0, 80);
  if (!title) { showToast('Enter a title for this calendar event.'); byId('plan-evt-title').focus(); return false; }
  const rawStartDate = byId('plan-evt-start-date').value;
  if (!parseIsoDate(rawStartDate)) { showToast('Choose a valid start date.'); byId('plan-evt-start-date').focus(); return false; }
  const rawEndDate = byId('plan-evt-end-date').value;
  const endDate = (parseIsoDate(rawEndDate) && rawEndDate >= rawStartDate) ? rawEndDate : rawStartDate;
  const allDay = Boolean(byId('plan-evt-allday').checked);
  let startMin = null;
  let endMin = null;
  if (!allDay) {
    startMin = parseClockToMin(byId('plan-evt-start-time').value);
    endMin = parseClockToMin(byId('plan-evt-end-time').value);
    if (startMin === null || endMin === null) { showToast('Enter valid start and end times (HH:MM).'); return false; }
    if (rawStartDate === endDate && endMin <= startMin) endMin = startMin >= 1439 ? 1440 : Math.min(1439, startMin + 30);
  }
  const rawKind = byId('plan-evt-kind').value;
  const kind = CALENDAR_EVENT_KINDS.includes(rawKind) ? rawKind : 'anchor';
  const editId = planUi.editingEventId;
  if (!editId && Object.keys(state.calendar || {}).length >= MAX_CALENDAR_EVENTS) {
    showToast(`Calendar limit of ${MAX_CALENDAR_EVENTS} entries reached.`);
    return false;
  }
  const prevEvt = editId ? (state.calendar?.[editId] || null) : null;
  const evtId = prevEvt ? prevEvt.id : makeId('evt');
  const rec = {
    id: evtId, title, kind, allDay, startDate: rawStartDate, endDate, startMin, endMin,
    recurrence: prevEvt?.recurrence ? { ...prevEvt.recurrence, byWeekday: [...(prevEvt.recurrence.byWeekday || [])], exDates: [...(prevEvt.recurrence.exDates || [])] } : null,
    goalId: prevEvt?.goalId || null,
    source: prevEvt?.source === 'ics' ? 'ics' : 'local',
    externalUid: prevEvt?.externalUid || null,
    sourceTag: prevEvt?.sourceTag || null,
    updatedAt: Date.now()
  };
  if (!storage.mutate(() => { state.calendar ||= {}; state.calendar[evtId] = rec; }, { meta: false, calendarId: evtId, immediate: true })) return false;
  planUi.eventFormOpen = false;
  planUi.editingEventId = null;
  const curSel = getPlanSelectedKey();
  if (curSel < rawStartDate || curSel > endDate) {
    planUi.selectedDateKey = rawStartDate;
    planUi.cursorDateKey = rawStartDate;
  }
  invalidateViews(['plan', 'focus']);
  showToast(editId ? `Updated "${title}".` : `Added "${title}" to calendar.`);
  return true;
}

function deleteCalendarEvent(evtId) {
  if (!ensureWritable()) return false;
  const existing = state.calendar?.[evtId];
  if (!existing) return false;
  const title = existing.title;
  if (!storage.mutate(() => { delete state.calendar[evtId]; }, { meta: false, deletedCalendarId: evtId, immediate: true })) return false;
  if (planUi.editingEventId === evtId) { planUi.eventFormOpen = false; planUi.editingEventId = null; }
  invalidateViews(['plan', 'focus']);
  showToast(`Removed "${title}" from calendar.`);
  return true;
}

function openPlanSketchEditor(startMin = null, dateKey = null, editBlockId = null) {
  if (!ensureWritable()) return false;
  const selKey = parseIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  planUi.selectedDateKey = selKey;
  planUi.sketchFormOpen = true;
  planUi.eventFormOpen = false;
  planUi.editingEventId = null;
  if (editBlockId) {
    const existing = !(selKey === activeDateKey && isBlockLiveActive(editBlockId)) ? (state.days[selKey]?.blocks || []).find((b) => b.id === editBlockId && b.state === 'anchored') : null;
    if (existing) {
      planUi.editingBlockId = existing.id;
      planUi.sketchDraftStartMin = Number.isInteger(existing.plannedStartMin) ? existing.plannedStartMin : 540;
      byId('plan-sk-duration').value = String(clampInt(existing.plannedMin, 5, 180, 25));
      byId('plan-sk-intent').value = existing.intent || '';
      renderPlanEditors(selKey);
      byId('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      byId('plan-sk-start-time')?.focus();
      return true;
    }
  }
  planUi.editingBlockId = null;
  const defaultStart = Math.max(540, sanitizeDayWindow(state.dayWindow, state.dayCutoffMin).dayStartMin);
  planUi.sketchDraftStartMin = Number.isInteger(startMin) ? clampInt(startMin, 0, 1435, defaultStart) : defaultStart;
  byId('plan-sk-duration').value = String(clampInt(state.focusMin, 5, 180, 25));
  byId('plan-sk-intent').value = '';
  renderPlanEditors(selKey);
  byId('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  byId('plan-sk-intent')?.focus();
  return true;
}

function closePlanSketchEditor() {
  planUi.sketchFormOpen = false;
  planUi.editingBlockId = null;
  planUi.sketchDraftStartMin = null;
  renderPlanEditors(getPlanSelectedKey());
}

function savePlanSketch() {
  if (!ensureWritable()) return false;
  const key = getPlanSelectedKey();
  const editId = planUi.editingBlockId;
  const res = upsertPlannedBlock({
    dateKey: key,
    startRaw: byId('plan-sk-start-time').value,
    durRaw: byId('plan-sk-duration').value,
    intentRaw: byId('plan-sk-intent').value,
    editId,
    startFocusId: 'plan-sk-start-time',
    durFocusId: 'plan-sk-duration'
  });
  if (!res) return false;
  planUi.sketchFormOpen = false;
  planUi.editingBlockId = null;
  planUi.selectedBlockId = res.savedId;
  invalidateViews(['plan', 'focus']);
  showToast(editId
    ? `Updated planned block (${formatMinAsClock(res.snappedStart)}).`
    : `Planned ${res.durMin}m on ${formatDateNice(key, false)} at ${formatMinAsClock(res.snappedStart)}.`);
  return true;
}

function removePlanDateBlock(dateKey, blockId) {
  if (!ensureWritable()) return false;
  const key = parseIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  if (!deletePlannedBlock(key, blockId)) return false;
  if (planUi.editingBlockId === blockId) { planUi.sketchFormOpen = false; planUi.editingBlockId = null; }
  invalidateViews(['plan', 'focus']);
  showToast('Removed planned sketch.');
  return true;
}
