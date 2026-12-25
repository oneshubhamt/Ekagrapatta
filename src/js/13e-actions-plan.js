/* =========================================================================
 * 6E. PLAN CALENDAR, HORIZON OVERVIEW, .ICS IMPORT/EXPORT & EVENT CRUD
 * ========================================================================= */
function inspectDaylinePointMarker(evtId, openEditorIfWritable = false, dateKey = null) {
  const evt = evtId ? (state.calendar?.[evtId] || null) : null;
  if (!evt || evt.timeMode !== 'point') return false;
  if (openEditorIfWritable && storage.getMode() !== 'readonly') {
    return openCalendarEventEditor(evt.id, dateKey || evt.startDate);
  }
  const g = evt.goalId ? findGoalById(evt.goalId) : null;
  const clk = Number.isInteger(evt.startMin) ? formatMinAsClock(evt.startMin) : '';
  showToast(`◇ ${clk} · ${evt.title}${g ? ` (${g.name})` : ''}`);
  return true;
}

function expandPlanStudioWindow(edge, stepMin = 120) {
  const step = clampInt(stepMin, 60, 360, 120);
  const { ctx, floorMin, maxEnd, win } = resolvePlanStudioWindow(getPlanSelectedKey());

  if (edge === 'earlier') {
    if (win.startMin <= floorMin) return false;
    planUi.studioPadBeforeMin = Math.min(ctx.win.startMin - floorMin, (planUi.studioPadBeforeMin || 0) + step);
  } else if (edge === 'later') {
    if (win.endMin >= maxEnd) return false;
    planUi.studioPadAfterMin = Math.min(maxEnd - ctx.win.endMin, (planUi.studioPadAfterMin || 0) + step);
  } else {
    return false;
  }
  if (shellUi.activeView !== 'plan' || planUi.dayTab === 'hours') invalidateViews(['plan']);
  return true;
}

function syncPlanWeekRowOrigin(dateKey) {
  const root = document.documentElement;
  if (!root || !root.style || typeof root.style.setProperty !== 'function') return;
  const clean = isValidIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  const cells = getMonthGridDates(clean);
  const rows = Math.max(1, Math.round(cells.length / 7));
  const idx = cells.findIndex((c) => c.dateKey === clean);
  const row = idx >= 0 ? Math.floor(idx / 7) : Math.floor(rows / 2);
  const gridTop = 8;
  const gridSpan = 84;
  const topPct = Math.round(gridTop + (row / rows) * gridSpan);
  const botPct = Math.max(0, Math.round((100 - gridTop - gridSpan) + ((rows - row - 1) / rows) * gridSpan));
  const midPct = Math.round(gridTop + ((row + 0.5) / rows) * gridSpan);
  root.style.setProperty('--plan-clip-top', `${topPct}%`);
  root.style.setProperty('--plan-clip-bot', `${botPct}%`);
  root.style.setProperty('--plan-week-origin-y', `${midPct}%`);
}

function renderPlanWithTransition(vtType, afterRender = null, onSettled = null) {
  if (shellUi.activeView !== 'plan') {
    invalidateViews(['plan']);
    return;
  }
  const run = (usedVt) => {
    renderPlanView();
    if (!usedVt && (vtType === 'plan-expand' || vtType === 'plan-collapse')) {
      const mEl = byId('plan-month-view');
      const wEl = byId('plan-week-view');
      mEl?.classList.remove('is-plan-expand', 'is-plan-collapse');
      wEl?.classList.remove('is-plan-expand', 'is-plan-collapse');
      const targetEl = planUi.mode === 'week' ? wEl : mEl;
      if (targetEl) {
        void targetEl.offsetWidth;
        targetEl.classList.add(vtType === 'plan-expand' ? 'is-plan-expand' : 'is-plan-collapse');
      }
    }
    if (typeof afterRender === 'function') afterRender();
  };
  if (vtType) runViewTransition(run, vtType, onSettled);
  else {
    run(false);
    if (typeof onSettled === 'function') onSettled();
  }
}

function setPlanMode(nextMode) {
  if (nextMode === 'day') {
    const targetMode = planUi.mode === 'week' ? 'week' : 'month';
    const changed = planUi.mode !== targetMode || planUi.dayTab !== 'hours';
    if (!changed && shellUi.activeView === 'plan') return false;
    planUi.mode = targetMode;
    planUi.dayTab = 'hours';
    planUi.cursorDateKey = getPlanSelectedKey();
    invalidateViews(['plan']);
    if (changed) syncAppNav('push');
    return true;
  }
  const clean = nextMode === 'week' ? 'week' : 'month';
  if (planUi.mode === clean && shellUi.activeView === 'plan') return false;
  const prevMode = planUi.mode;
  const changed = prevMode !== clean;
  const focusKey = getPlanSelectedKey();
  planUi.mode = clean;
  planUi.cursorDateKey = focusKey;
  if (changed) syncPlanWeekRowOrigin(focusKey);
  const vt = changed ? (clean === 'week' ? 'plan-expand' : 'plan-collapse') : '';
  renderPlanWithTransition(vt);
  if (changed) syncAppNav(clean === 'week' ? 'push' : 'pop-if-match');
  return true;
}

function setPlanDayTab(nextTab) {
  const clean = nextTab === 'hours' ? 'hours' : 'agenda';
  if (planUi.dayTab === clean) return false;
  planUi.dayTab = clean;
  invalidateViews(['plan']);
  syncAppNav(clean === 'hours' ? 'push' : 'pop-if-match');
  return true;
}

function togglePlanHorizon(force = null) {
  const next = typeof force === 'boolean' ? force : !(planUi.horizonOpen !== false);
  if ((planUi.horizonOpen !== false) === next) return next;
  planUi.horizonOpen = next;
  if (shellUi.activeView === 'plan') renderPlanHorizonView(getPlanCursorKey(), activeDateKey);
  else invalidateViews(['plan']);
  return next;
}

function togglePlanRhythmPicker(force = null) {
  planUi.rhythmOpen = typeof force === 'boolean' ? force : !planUi.rhythmOpen;
  invalidateViews(['plan']);
  return planUi.rhythmOpen;
}

function togglePlanEvtMore(force = null) {
  planUi.evtMoreOpen = typeof force === 'boolean' ? force : !planUi.evtMoreOpen;
  if (shellUi.activeView === 'plan' && planUi.eventFormOpen) renderPlanEditors(getPlanSelectedKey());
  else if (shellUi.activeView !== 'plan') invalidateViews(['plan']);
  return planUi.evtMoreOpen;
}

function setPlanHorizonMonths(months) {
  const clean = (months === 3 || months === 12) ? months : 6;
  if (planUi.horizonMonths === clean && planUi.horizonOpen !== false) return false;
  planUi.horizonMonths = clean;
  planUi.horizonOpen = true;
  if (shellUi.activeView === 'plan') renderPlanHorizonView(getPlanCursorKey(), activeDateKey);
  else invalidateViews(['plan']);
  return true;
}

function togglePlanTools(force = null) {
  planUi.toolsOpen = typeof force === 'boolean' ? force : !planUi.toolsOpen;
  invalidateViews(['plan']);
  return planUi.toolsOpen;
}

function setPlanStampMode(mode) {
  if (!ensureWritable()) return false;
  const valid = mode === 'reset' || DAY_MODES.includes(mode);
  const next = (!valid || planUi.stampMode === mode) ? null : mode;
  planUi.stampMode = next;
  if (next) planUi.toolsOpen = true;
  invalidateViews(['plan']);
  return true;
}

function fillOpenPocketWithBlocks(dateKey, startMin, endMin) {
  if (!ensureWritable()) return 0;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  const s = clampInt(Math.ceil(Number(startMin) / 5) * 5, 0, 1800, null);
  const e = clampInt(Math.floor(Number(endMin) / 5) * 5, 0, 1800, null);
  if (s === null || e === null || e <= s) return 0;
  const focusMin = clampInt(state.config.focusMin, 5, 180, 25);
  const restMin = clampInt(state.config.restMin, 0, 60, 5);
  const stride = focusMin + restMin;
  const dur = e - s;
  if (dur < Math.max(15, focusMin)) return 0;
  const rawCount = stride > 0 ? Math.max(1, Math.floor((dur + restMin) / stride)) : 1;
  const existingLen = state.days[key]?.blocks?.length || 0;
  const count = Math.min(6, rawCount, Math.max(0, MAX_BLOCKS_PER_DAY - existingLen));
  if (count <= 0) {
    showToast(`Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached.`);
    return 0;
  }
  const goal = getActiveGoal();
  const dom = getActiveDomain();
  let added = 0;
  const ok = storage.mutateDay(key, () => {
    const day = ensureDay(state, key);
    for (let i = 0; i < count; i += 1) {
      if (day.blocks.length >= MAX_BLOCKS_PER_DAY) break;
      const blkStart = s + i * stride;
      if (blkStart + focusMin > e) break;
      day.blocks.push({
        id: makeId('blk'),
        kind: 'focus',
        state: 'anchored',
        goalId: goal.id,
        domainId: dom.id,
        intent: '',
        posture: state.local.posture,
        bucket: null,
        plannedStartMin: fromLogicalDayMin(blkStart),
        plannedMin: focusMin,
        startAt: null,
        endAt: null,
        actualMin: null,
        source: null,
        rating: null,
        ref: null
      });
      added += 1;
    }
  }, { immediate: true });
  if (!ok || added === 0) return 0;
  invalidateViews(key < activeDateKey ? ['focus', 'plan', 'insights'] : ['focus', 'plan']);
  showToast(`Filled pocket with ${added}× ${focusMin}m ${dom.name} ${added === 1 ? 'block' : 'blocks'}.`);
  return added;
}

function importIcsText(rawText, fileName = 'import.ics') {
  if (!ensureWritable()) return { added: 0, updated: 0, removed: 0, skipped: 0 };
  const cleanTag = String(fileName || 'import.ics').trim().slice(0, 64) || 'import.ics';
  const parsed = parseIcsText(rawText, cleanTag);
  if (parsed.events.length === 0) {
    showToast('No valid VEVENT entries found in .ics file.');
    return { added: 0, updated: 0, removed: 0, skipped: parsed.skipped };
  }
  const byUid = new Map();
  const incomingUids = new Set();
  for (const incoming of parsed.events) {
    if (incoming?.externalUid) incomingUids.add(incoming.externalUid);
  }
  const existingIds = new Set();
  const removedIdSet = new Set();
  const candidateMap = new Map();
  for (const existing of Object.values(state.calendar || {})) {
    if (!existing || !existing.id) continue;
    existingIds.add(existing.id);
    if (existing.externalUid) byUid.set(existing.externalUid, existing);
    if (
      existing.source === 'ics'
      && (existing.sourceTag || 'import.ics') === cleanTag
      && existing.externalUid
      && !incomingUids.has(existing.externalUid)
    ) {
      removedIdSet.add(existing.id);
    } else {
      candidateMap.set(existing.id, existing);
    }
  }
  const updatedIds = new Set();
  const newIds = new Set();
  let skipped = parsed.skipped;
  const now = Date.now();
  for (const incoming of parsed.events) {
    const existing = incoming.externalUid ? byUid.get(incoming.externalUid) : null;
    if (existing) {
      const merged = {
        ...incoming,
        id: existing.id,
        goalId: existing.goalId || null,
        updatedAt: now
      };
      candidateMap.set(existing.id, merged);
      if (incoming.externalUid) byUid.set(incoming.externalUid, merged);
      if (existingIds.has(existing.id)) updatedIds.add(existing.id);
    } else {
      candidateMap.set(incoming.id, incoming);
      if (incoming.externalUid) byUid.set(incoming.externalUid, incoming);
      newIds.add(incoming.id);
    }
  }
  if (candidateMap.size > MAX_CALENDAR_EVENTS) {
    const todayKey = getActiveDateKey();
    const ranked = Array.from(candidateMap.values()).sort((a, b) => compareCalendarEventPriority(a, b, todayKey));
    for (let i = MAX_CALENDAR_EVENTS; i < ranked.length; i += 1) {
      const dropped = ranked[i];
      candidateMap.delete(dropped.id);
      if (existingIds.has(dropped.id)) {
        removedIdSet.add(dropped.id);
        updatedIds.delete(dropped.id);
      } else if (newIds.delete(dropped.id)) {
        skipped += 1;
      }
    }
  }
  const touchedIdSet = new Set([...updatedIds, ...newIds]);
  const plannedWrites = Array.from(touchedIdSet).map((id) => candidateMap.get(id)).filter(Boolean);
  const touchedIds = plannedWrites.map((evt) => evt.id);
  const removedIds = Array.from(removedIdSet);
  const added = newIds.size;
  const updated = updatedIds.size;

  if (touchedIds.length > 0 || removedIds.length > 0) {
    const ok = storage.mutateCalendar(() => {
      state.calendar ||= {};
      for (const id of removedIds) delete state.calendar[id];
      for (const evt of plannedWrites) state.calendar[evt.id] = evt;
    }, {
      calendarIds: touchedIds.length > 0 ? touchedIds : undefined,
      deletedCalendarIds: removedIds.length > 0 ? removedIds : undefined,
      immediate: true
    });
    if (!ok) return { added: 0, updated: 0, removed: 0, skipped };
  }
  const closedEditor = Boolean(planUi.editingEventId && removedIds.includes(planUi.editingEventId));
  if (closedEditor) resetPlanEventFormState();
  if (added > 0 || updated > 0 || removedIds.length > 0) planUi.toolsOpen = true;
  invalidateViews(['plan', 'focus']);
  if (closedEditor) syncAppNav('pop-if-match');
  const removed = removedIds.length;
  showToast(`Imported .ics: ${added} added${updated ? `, ${updated} updated` : ''}${removed ? `, ${removed} removed` : ''}${skipped ? `, ${skipped} skipped` : ''}.`);
  return { added, updated, removed, skipped };
}

function removeIcsFeed(sourceTag) {
  if (!ensureWritable()) return 0;
  const tag = String(sourceTag || '').trim();
  if (!tag) return 0;
  const toRemove = Object.values(state.calendar || {})
    .filter((evt) => evt && evt.source === 'ics' && (evt.sourceTag || 'import.ics') === tag)
    .map((evt) => evt.id);
  if (toRemove.length === 0) return 0;
  if (!storage.mutateCalendar(() => {
    for (const id of toRemove) delete state.calendar[id];
  }, { deletedCalendarIds: toRemove, immediate: true })) return 0;
  const closedEditor = Boolean(planUi.editingEventId && toRemove.includes(planUi.editingEventId));
  if (closedEditor) resetPlanEventFormState();
  invalidateViews(['plan', 'focus']);
  if (closedEditor) syncAppNav('pop-if-match');
  showToast(`Removed ${toRemove.length} ${toRemove.length === 1 ? 'event' : 'events'} from ${tag}.`);
  return toRemove.length;
}

function exportPlanIcs() {
  const todayKey = getActiveDateKey();
  const { ics, count } = buildIcsExport(state, { includePlanned: true, includeMilestones: true, fromDate: todayKey });
  const fname = `ekagrapatta-plan-${todayKey}.ics`;
  downloadFile(fname, ics, 'text/calendar;charset=utf-8');
  showToast(`Exported ${count} calendar ${count === 1 ? 'entry' : 'entries'} (${fname}).`);
  return count;
}

function importPlanIcsFile(file) {
  if (!file || !ensureWritable()) return;
  const reader = new FileReader();
  reader.onload = () => { importIcsText(String(reader.result || ''), file.name || 'import.ics'); };
  reader.onerror = () => { showToast('Could not read .ics file.'); };
  reader.readAsText(file);
}

function selectPlanDate(dateKey, openHours = false, opts = {}) {
  if (!isValidIsoDate(dateKey)) return false;
  const prevMode = planUi.mode;
  const prevDayTab = planUi.dayTab;
  const prevCursor = getPlanCursorKey();
  const hadEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
  checkMidnightRollover();
  planUi.selectedDateKey = dateKey;
  planUi.cursorDateKey = dateKey;
  resetPlanTransientUi();
  if (openHours) planUi.dayTab = 'hours';
  else if (opts.dayTab === 'agenda' || opts.dayTab === 'hours') planUi.dayTab = opts.dayTab;
  if (opts.selectedBlockId) planUi.selectedBlockId = opts.selectedBlockId;
  const hasSketch = opts.sketchStartMin !== undefined && Number.isInteger(opts.sketchStartMin) && storage.getMode() !== 'readonly';
  if (hasSketch) {
    planUi.sketchFormOpen = true;
    planUi.sketchDraftStartMin = clampInt(opts.sketchStartMin, 0, 1435, 540);
    byId('plan-sk-duration').value = String(clampInt(state.config.focusMin, 5, 180, 25));
    byId('plan-sk-intent').value = '';
  }
  const monthChanged = planUi.mode === 'month' && prevMode === 'month' && prevCursor.slice(0, 7) !== dateKey.slice(0, 7);
  const weekChanged = planUi.mode === 'week' && prevMode === 'week' && getWeekDates(prevCursor)[0] !== getWeekDates(dateKey)[0];
  const vt = (monthChanged || weekChanged) ? (dateKey > prevCursor ? 'plan-next' : 'plan-prev') : '';
  const onSettled = hasSketch
    ? () => {
        byId('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        byId('plan-sk-intent')?.focus();
      }
    : (opts.selectedBlockId
        ? () => { byId('plan-day-sheet')?.querySelector?.('.plan-stream-row.is-selected')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }
        : null);
  renderPlanWithTransition(vt, null, onSettled);
  if (!opts.skipNavSync) {
    const openedHours = planUi.dayTab === 'hours' && prevDayTab !== 'hours';
    const closedHours = planUi.dayTab === 'agenda' && prevDayTab === 'hours';
    const pushedLayer = openedHours || (hasSketch && !hadEditor);
    const poppedLayer = !pushedLayer && (closedHours || (!hasSketch && hadEditor));
    syncAppNav(pushedLayer ? 'push' : (poppedLayer ? 'pop-if-match' : 'replace'));
  }
  return true;
}

function openPlanForDate(dateKey, mode = 'day') {
  const todayKey = getActiveDateKey();
  const cleanKey = isValidIsoDate(dateKey) ? dateKey : todayKey;
  planUi.selectedDateKey = cleanKey;
  planUi.cursorDateKey = cleanKey;
  if (mode === 'week') {
    planUi.mode = 'week';
  } else {
    planUi.mode = 'month';
    planUi.dayTab = mode === 'month' ? 'agenda' : 'hours';
  }
  resetPlanTransientUi();
  invalidateViews(['plan']);
  const alreadyPlan = shellUi.activeView === 'plan';
  setWorkspaceView('plan');
  if (alreadyPlan) syncAppNav('push');
  return true;
}

function shiftPlanPeriod(delta) {
  const todayKey = getActiveDateKey();
  const dir = delta < 0 ? -1 : 1;
  const cur = getPlanCursorKey();
  const hadEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
  let nextKey = cur;
  if (planUi.mode === 'week') {
    nextKey = dateKeyOffset(cur, dir * 7);
    planUi.selectedDateKey = nextKey;
  } else {
    const baseFirst = `${(isValidIsoDate(cur) ? cur : todayKey).slice(0, 7)}-01`;
    nextKey = addCivilMonthsClamped(baseFirst, dir) || cur;
    planUi.selectedDateKey = nextKey.slice(0, 7) === todayKey.slice(0, 7) ? todayKey : nextKey;
  }
  planUi.cursorDateKey = nextKey;
  resetPlanTransientUi();
  renderPlanWithTransition(dir > 0 ? 'plan-next' : 'plan-prev');
  syncAppNav(hadEditor ? 'pop-if-match' : 'replace');
  return true;
}

function jumpPlanToday() {
  const today = getActiveDateKey();
  const prevCursor = getPlanCursorKey();
  const hadEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
  const periodChanged = planUi.mode === 'week'
    ? getWeekDates(prevCursor)[0] !== getWeekDates(today)[0]
    : prevCursor.slice(0, 7) !== today.slice(0, 7);
  planUi.cursorDateKey = today;
  planUi.selectedDateKey = today;
  resetPlanTransientUi();
  renderPlanWithTransition(periodChanged ? (today > prevCursor ? 'plan-next' : 'plan-prev') : '');
  syncAppNav(hadEditor ? 'pop-if-match' : 'replace');
  return true;
}

function setDateDayMode(dateKey, nextMode) {
  if (!ensureWritable()) return false;
  const cleanKey = isValidIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  const existing = state.days[cleanKey] || null;
  const scheduledMode = resolveDayRhythm(state, cleanKey, createEmptyDay()).mode;
  const rawReset = nextMode === 'reset' || nextMode === null;
  const requested = DAY_MODES.includes(nextMode) ? nextMode : 'standard';
  const toggleOff = !rawReset && existing?.dayMode === requested && !existing.floorPinned;
  const mode = (rawReset || toggleOff || requested === scheduledMode) ? null : requested;

  const prevMode = existing?.dayMode ?? null;
  if (prevMode === mode && !existing?.floorPinned) return false;

  const ok = storage.mutateDay(cleanKey, () => {
    const day = ensureDay(state, cleanKey);
    const hasLogged = getInscribedFocusBlocks(day).length > 0;
    day.dayMode = mode;
    day.floorPinned = false;
    day.floorLocked = null;
    if (hasLogged) {
      const r = resolveDayRhythm(state, cleanKey, day);
      day.floorLocked = { value: r.floor, unit: r.unit };
    }
  }, { immediate: true });
  if (!ok) return false;
  const affectsFocus = cleanKey <= activeDateKey && cleanKey >= dateKeyOffset(activeDateKey, -6);
  invalidateViews(affectsFocus ? ['focus', 'plan', 'insights'] : ['plan', 'insights']);
  if (mode === null) {
    showToast(`Reset ${formatDateNice(cleanKey, false)} to your scheduled rhythm.`);
  } else {
    const lbl = DAY_MODE_META[mode]?.label || 'Standard';
    showToast(`Set ${formatDateNice(cleanKey, false)} to ${lbl}.`);
  }
  return true;
}

function openCalendarEventEditor(evtId = null, dateKey = null, opts = {}) {
  if (!ensureWritable()) return false;
  checkMidnightRollover();
  const selKey = isValidIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  const existing = evtId ? (state.calendar?.[evtId] || null) : null;
  if (evtId && !existing) return false;
  if (!existing && Object.keys(state.calendar || {}).length >= MAX_CALENDAR_EVENTS) {
    showToast(`Calendar limit of ${MAX_CALENDAR_EVENTS} entries reached.`);
    return false;
  }
  const hadEditor = Boolean(opts?.hadEditor) || planUi.eventFormOpen || planUi.sketchFormOpen;
  planUi.selectedDateKey = selKey;
  planUi.eventFormOpen = true;
  resetPlanSketchFormState();
  planUi.editingEventId = existing ? existing.id : null;
  const hasAdvanced = Boolean(
    existing && (
      existing.goalId
      || existing.recurrence
      || (existing.endDate && existing.endDate !== existing.startDate)
    )
  );
  planUi.evtMoreOpen = hasAdvanced;
  byId('plan-evt-title').value = existing ? existing.title : '';
  byId('plan-evt-kind').value = existing && CALENDAR_EVENT_KINDS.includes(existing.kind) ? existing.kind : 'anchor';
  planUi.evtDraftGoalId = (existing?.goalId && findGoalById(existing.goalId)) ? existing.goalId : '';
  const initMode = existing && CALENDAR_TIME_MODES.includes(existing.timeMode) ? existing.timeMode : 'interval';
  planUi.evtDraftTimeMode = initMode;
  byId('plan-evt-start-date').value = existing ? existing.startDate : selKey;
  byId('plan-evt-end-date').value = existing ? (existing.endDate || existing.startDate) : selKey;
  byId('plan-evt-start-time').value = existing && existing.timeMode !== 'allDay' && Number.isInteger(existing.startMin)
    ? formatMinAsClock(Math.min(1439, existing.startMin))
    : '10:00';
  byId('plan-evt-end-time').value = existing && existing.timeMode === 'interval' && Number.isInteger(existing.endMin)
    ? formatMinAsClock(Math.min(1439, existing.endMin))
    : '11:00';
  byId('plan-evt-repeat').value = existing?.recurrence?.freq || 'none';
  byId('plan-evt-rec-interval').value = String(existing?.recurrence?.interval || 1);
  byId('plan-evt-rec-until').value = existing?.recurrence?.until || '';
  planUi.evtRecWeekdays = existing?.recurrence?.byWeekday?.length
    ? [...existing.recurrence.byWeekday]
    : [getCivilWeekday(existing ? existing.startDate : selKey)];
  invalidateViews(['plan']);
  byId('plan-event-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  byId('plan-evt-title')?.focus();
  syncAppNav(hadEditor ? 'replace' : 'push');
  return true;
}

function setPlanEventTimeMode(nextMode) {
  const clean = CALENDAR_TIME_MODES.includes(nextMode) ? nextMode : 'interval';
  if (planUi.evtDraftTimeMode === clean) return false;
  planUi.evtDraftTimeMode = clean;
  if (clean === 'point') {
    const st = byId('plan-evt-start-date').value;
    if (st) byId('plan-evt-end-date').value = st;
  } else if (clean === 'interval') {
    const sm = parseClockToMin(byId('plan-evt-start-time').value);
    const em = parseClockToMin(byId('plan-evt-end-time').value);
    if (sm !== null && (em === null || (byId('plan-evt-start-date').value === byId('plan-evt-end-date').value && em <= sm))) {
      byId('plan-evt-end-time').value = formatMinAsClock(Math.min(1439, sm + 60));
    }
  }
  renderPlanEditors(getPlanSelectedKey());
  return true;
}

function closeCalendarEventEditor() {
  const wasOpen = planUi.eventFormOpen;
  resetPlanEventFormState();
  invalidateViews(['plan']);
  if (wasOpen) {
    flushPendingRemoteSync();
    syncAppNav('pop-if-match');
  }
}

function saveCalendarEvent() {
  if (!ensureWritable()) return false;
  const title = byId('plan-evt-title').value.trim().slice(0, 80);
  if (!title) { showToast('Enter a title for this calendar event.'); byId('plan-evt-title').focus(); return false; }
  const rawStartDate = byId('plan-evt-start-date').value;
  if (!isValidIsoDate(rawStartDate)) { showToast('Choose a valid start date.'); byId('plan-evt-start-date').focus(); return false; }
  const timeMode = CALENDAR_TIME_MODES.includes(planUi.evtDraftTimeMode) ? planUi.evtDraftTimeMode : 'interval';
  const rawEndDate = byId('plan-evt-end-date').value;
  const endDate = timeMode === 'point'
    ? rawStartDate
    : ((isValidIsoDate(rawEndDate) && rawEndDate >= rawStartDate) ? rawEndDate : rawStartDate);
  let startMin = null;
  let endMin = null;
  if (timeMode === 'point') {
    startMin = parseClockToMin(byId('plan-evt-start-time').value);
    if (startMin === null) { showToast('Enter a valid time (HH:MM).'); return false; }
  } else if (timeMode === 'interval') {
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
  const repFreq = byId('plan-evt-repeat').value;
  let recurrence = null;
  if (repFreq === 'daily' || repFreq === 'weekly' || repFreq === 'monthly' || repFreq === 'yearly') {
    const rawUntil = byId('plan-evt-rec-until').value;
    const until = (isValidIsoDate(rawUntil) && rawUntil >= rawStartDate) ? rawUntil : '';
    const byWeekday = repFreq === 'weekly'
      ? (planUi.evtRecWeekdays.length > 0 ? [...planUi.evtRecWeekdays].sort((a, b) => a - b) : [getCivilWeekday(rawStartDate)])
      : [];
    recurrence = sanitizeRecurrence({
      freq: repFreq,
      interval: clampInt(byId('plan-evt-rec-interval').value, 1, 12, 1),
      byWeekday,
      until,
      exDates: prevEvt?.recurrence?.exDates ? [...prevEvt.recurrence.exDates] : []
    });
  }
  const rawGoalId = byId('plan-evt-goal').value;
  const goalId = (rawGoalId && findGoalById(rawGoalId)) ? rawGoalId : null;
  const rec = {
    id: evtId, title, kind, timeMode, startDate: rawStartDate, endDate, startMin, endMin,
    recurrence,
    goalId,
    source: prevEvt?.source === 'ics' ? 'ics' : 'local',
    externalUid: prevEvt?.externalUid || null,
    sourceTag: prevEvt?.sourceTag || null,
    updatedAt: Date.now()
  };
  if (!storage.mutateCalendar(() => { state.calendar ||= {}; state.calendar[evtId] = rec; }, { calendarId: evtId, immediate: true })) return false;
  resetPlanEventFormState();
  const curSel = getPlanSelectedKey();
  const keepsCurSel = rec.recurrence
    ? (curSel >= rawStartDate && (!rec.recurrence.until || curSel <= rec.recurrence.until))
    : (curSel >= rawStartDate && curSel <= endDate);
  if (!keepsCurSel) {
    planUi.selectedDateKey = rawStartDate;
    planUi.cursorDateKey = rawStartDate;
  }
  invalidateViews(['plan', 'focus']);
  flushPendingRemoteSync();
  syncAppNav('pop-if-match');
  showToast(editId ? `Updated "${title}".` : `Added "${title}" to calendar.`);
  return true;
}

function skipCalendarEventOccurrence(evtId, occDate) {
  if (!ensureWritable()) return false;
  if (!isValidIsoDate(occDate)) return false;
  const existing = state.calendar?.[evtId];
  if (!existing || !existing.recurrence) return false;
  if ((existing.recurrence.exDates || []).includes(occDate)) return false;
  const title = existing.title;
  if (!storage.mutateCalendar(() => {
    const tgt = state.calendar?.[evtId];
    if (!tgt?.recurrence) return;
    tgt.recurrence.exDates ||= [];
    if (!tgt.recurrence.exDates.includes(occDate) && tgt.recurrence.exDates.length < 200) {
      tgt.recurrence.exDates.push(occDate);
      tgt.updatedAt = Date.now();
    }
  }, { calendarId: evtId, immediate: true })) return false;
  invalidateViews(['plan', 'focus']);
  showToast(`Skipped "${title}" on ${formatDateNice(occDate, false)}.`);
  return true;
}

function deleteCalendarEvent(evtId) {
  if (!ensureWritable()) return false;
  const existing = state.calendar?.[evtId];
  if (!existing) return false;
  const title = existing.title;
  if (!storage.mutateCalendar(() => { delete state.calendar[evtId]; }, { deletedCalendarId: evtId, immediate: true })) return false;
  const closedEditor = planUi.editingEventId === evtId;
  if (closedEditor) resetPlanEventFormState();
  invalidateViews(['plan', 'focus']);
  if (closedEditor) syncAppNav('pop-if-match');
  showToast(`Removed "${title}" from calendar.`);
  return true;
}

function openPlanSketchEditor(startMin = null, dateKey = null, editBlockId = null) {
  if (!ensureWritable()) return false;
  checkMidnightRollover();
  const todayKey = activeDateKey;
  const hadEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
  const selKey = isValidIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  const defaultStart = selKey === todayKey
    ? getDefaultSketchStartMin()
    : Math.max(540, sanitizeDayWindow(state.config.dayWindow, state.config.dayCutoffMin).dayStartMin);
  if (editBlockId) {
    if (isBlockLiveActive(editBlockId)) {
      showToast('Finish or reset the active timer before editing this block.');
      return false;
    }
    const existing = (state.days[selKey]?.blocks || []).find((b) => b.id === editBlockId && (b.state === 'anchored' || b.state === 'bead'));
    if (!existing) return false;
    planUi.selectedDateKey = selKey;
    planUi.sketchFormOpen = true;
    resetPlanEventFormState();
    planUi.editingBlockId = existing.id;
    planUi.sketchDraftKind = existing.state === 'bead' ? 'bead' : 'anchored';
    planUi.sketchDraftBucket = BLOCK_BUCKETS.includes(existing.bucket) ? existing.bucket : 'anytime';
    planUi.sketchDraftStartMin = Number.isInteger(existing.plannedStartMin) ? existing.plannedStartMin : defaultStart;
    byId('plan-sk-duration').value = String(clampInt(existing.plannedMin, 5, 180, 25));
    byId('plan-sk-intent').value = existing.intent || '';
    invalidateViews(['plan']);
    byId('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    byId(existing.state === 'bead' ? 'plan-sk-bucket-select' : 'plan-sk-start-time')?.focus();
    syncAppNav(hadEditor ? 'replace' : 'push');
    return true;
  }
  planUi.selectedDateKey = selKey;
  planUi.sketchFormOpen = true;
  resetPlanEventFormState();
  planUi.editingBlockId = null;
  planUi.sketchDraftKind = 'anchored';
  planUi.sketchDraftBucket = 'anytime';
  planUi.sketchDraftStartMin = Number.isInteger(startMin) ? clampInt(startMin, 0, 1435, defaultStart) : defaultStart;
  byId('plan-sk-duration').value = String(clampInt(state.config.focusMin, 5, 180, 25));
  byId('plan-sk-intent').value = '';
  invalidateViews(['plan']);
  byId('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  byId('plan-sk-intent')?.focus();
  syncAppNav(hadEditor ? 'replace' : 'push');
  return true;
}

function closePlanSketchEditor() {
  const wasOpen = planUi.sketchFormOpen;
  resetPlanSketchFormState();
  invalidateViews(['plan']);
  if (wasOpen) {
    flushPendingRemoteSync();
    syncAppNav('pop-if-match');
  }
}

function savePlanSketch() {
  if (!ensureWritable()) return false;
  const key = getPlanSelectedKey();
  const editId = planUi.editingBlockId;
  const isBead = planUi.sketchDraftKind === 'bead';
  const bucket = byId('plan-sk-bucket-select')?.value || planUi.sketchDraftBucket || 'anytime';
  const res = upsertPlannedBlock({
    dateKey: key,
    kindMode: isBead ? 'bead' : 'anchored',
    bucket,
    startRaw: byId('plan-sk-start-time').value,
    durRaw: byId('plan-sk-duration').value,
    intentRaw: byId('plan-sk-intent').value,
    editId,
    startFocusId: 'plan-sk-start-time',
    durFocusId: 'plan-sk-duration'
  });
  if (!res) return false;
  resetPlanSketchFormState(true);
  planUi.selectedBlockId = res.savedId;
  invalidateViews(key < activeDateKey ? ['plan', 'focus', 'insights'] : ['plan', 'focus']);
  flushPendingRemoteSync();
  syncAppNav('pop-if-match');
  showToast(res.isBead
    ? (editId ? `Updated unscheduled item (${getBucketLabel(res.bucket)}).` : `Added ${res.durMin}m unscheduled item on ${formatDateNice(key, false)} (${getBucketLabel(res.bucket)}).`)
    : (editId ? `Updated planned block (${formatPlannedStartLabel(res.snappedStart)}).` : `Planned ${res.durMin}m on ${formatDateNice(key, false)} at ${formatPlannedStartLabel(res.snappedStart)}.`));
  return true;
}

function removePlanDateBlock(dateKey, blockId) {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  if (!deletePlannedBlock(key, blockId)) return false;
  const closedEditor = planUi.editingBlockId === blockId;
  if (closedEditor) resetPlanSketchFormState();
  if (planUi.selectedBlockId === blockId) planUi.selectedBlockId = null;
  invalidateViews(key < activeDateKey ? ['plan', 'focus', 'insights'] : ['plan', 'focus']);
  if (closedEditor) syncAppNav('pop-if-match');
  showToast('Removed planned sketch.');
  return true;
}
