/* =========================================================================
 * 6E. PLAN CALENDAR, HORIZON OVERVIEW, .ICS IMPORT/EXPORT & EVENT CRUD
 * ========================================================================= */
import {
  BLOCK_BUCKETS, CALENDAR_EVENT_KINDS, CALENDAR_TIME_MODES, DAY_MODES,
  DAY_MODE_META, MAX_BLOCKS_PER_DAY, MAX_CALENDAR_EVENTS
} from './01-constants';
import {
  clampInt,
  dateKeyOffset,
  formatDateNice,
  formatIsoParts,
  formatMinAsClock,
  fromLogicalDayMin,
  getCivilWeekday,
  isOneOf,
  isValidIsoDate,
  makeId,
  parseClockToMin,
  parseEntityId,
  parseIsoParts,
  typedValues
} from './02a-utils-pure';
import { byId, byIdOrNull, byInput, bySelect, downloadFile } from './02b-dom';
import { cloneCalendarEvent, compareCalendarEventPriority, createEmptyDay, sanitizeDayWindow, sanitizeRecurrence } from './03-schema';
import { activeDateKey, findGoalById, state } from './03a-store';
import { addCivilMonthsClamped, buildIcsExport, parseIcsText } from './03b-calendar';
import { getActiveDomain, getActiveGoal, getInscribedFocusBlocks, resolveDayRhythm } from './03c-selectors';
import { storage } from './05c-storage-engine';
import {
  checkMidnightRollover, getActiveDateKey, planUi, resetPlanEventFormState,
  resetPlanSketchFormState, resetPlanTransientUi, shellUi, showToast, syncAppNav
} from './06-runtime';
import { isBlockLiveActive } from './07-timer';
import { formatPlannedStartLabel, getBucketLabel, getDefaultSketchStartMin } from './08a-dayline';
import { getMonthGridDates, getPlanCursorKey, getPlanSelectedKey, getWeekDates, renderPlanHorizonView } from './11c-render-plan-views';
import { renderPlanEditors, renderPlanView, resolvePlanStudioWindow } from './11d-render-plan-sheet';
import { invalidateViews, runViewTransition, setWorkspaceView } from './12-render-shell';
import { ensureWritable, flushPendingDayHeadline, flushPendingRemoteSync } from './13a-actions-focus';
import { deletePlannedBlock, upsertPlannedBlock } from './13d-actions-dayline';
import type {
  BlockBucket,
  BlockId,
  CalendarEvent,
  CalendarEventKind,
  CalendarTimeMode,
  DayMode,
  EventId,
  GoalId,
  IsoDateKey,
  PlannedFocusBlock,
  ReadonlyCalendarEvent,
  RecurrenceRule
} from './types/index';

export interface SelectPlanDateOptions {
  dayTab?: 'agenda' | 'hours';
  selectedBlockId?: BlockId | null;
  sketchStartMin?: number | null;
  skipNavSync?: boolean;
}

export interface ImportIcsSummary {
  added: number;
  updated: number;
  removed: number;
  skipped: number;
}

export function inspectDaylinePointMarker(evtId: EventId, openEditorIfWritable = false, dateKey: IsoDateKey | null = null): boolean {
  const evt = evtId ? (state.calendar?.[evtId] || null) : null;
  if (!evt || evt.timeMode !== 'point') return false;
  if (openEditorIfWritable && storage.getMode() !== 'readonly') return openCalendarEventEditor(evt.id, dateKey || evt.startDate);
  const g = evt.goalId ? findGoalById(evt.goalId) : null;
  const clk = Number.isInteger(evt.startMin) ? formatMinAsClock(evt.startMin) : '';
  showToast(`◇ ${clk} · ${evt.title}${g ? ` (${g.name})` : ''}`);
  return true;
}

export function expandPlanStudioWindow(edge: 'earlier' | 'later', stepMin = 120): boolean {
  const step = clampInt(stepMin, 60, 360, 120);
  const { ctx, floorMin, maxEnd, win } = resolvePlanStudioWindow(getPlanSelectedKey());
  if (edge === 'earlier') {
    if (win.startMin <= floorMin) return false;
    planUi.studioPadBeforeMin = Math.min(ctx.win.startMin - floorMin, (planUi.studioPadBeforeMin || 0) + step);
  } else if (edge === 'later') {
    if (win.endMin >= maxEnd) return false;
    planUi.studioPadAfterMin = Math.min(maxEnd - ctx.win.endMin, (planUi.studioPadAfterMin || 0) + step);
  } else return false;
  if (shellUi.activeView !== 'plan' || planUi.dayTab === 'hours') invalidateViews(['plan']);
  return true;
}

function syncPlanWeekRowOrigin(dateKey: IsoDateKey): void {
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

function renderPlanWithTransition(vtType: string, afterRender: (() => void) | null = null, onSettled: (() => void) | null = null): void {
  if (shellUi.activeView !== 'plan') { invalidateViews(['plan']); return; }
  const run = (usedVt: boolean): void => {
    renderPlanView();
    if (!usedVt && (vtType === 'plan-expand' || vtType === 'plan-collapse')) {
      const mEl = byIdOrNull('plan-month-view');
      const wEl = byIdOrNull('plan-week-view');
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
  else { run(false); if (typeof onSettled === 'function') onSettled(); }
}

export function setPlanMode(nextMode: 'month' | 'week' | 'day'): boolean {
  if (nextMode === 'day') {
    const targetMode: 'month' | 'week' = planUi.mode === 'week' ? 'week' : 'month';
    const changed = planUi.mode !== targetMode || planUi.dayTab !== 'hours';
    if (!changed && shellUi.activeView === 'plan') return false;
    planUi.mode = targetMode;
    planUi.dayTab = 'hours';
    planUi.cursorDateKey = getPlanSelectedKey();
    invalidateViews(['plan']);
    if (changed) syncAppNav('push');
    return true;
  }
  const clean: 'month' | 'week' = nextMode === 'week' ? 'week' : 'month';
  if (planUi.mode === clean && shellUi.activeView === 'plan') return false;
  const changed = planUi.mode !== clean;
  const focusKey = getPlanSelectedKey();
  planUi.mode = clean;
  planUi.cursorDateKey = focusKey;
  if (changed) syncPlanWeekRowOrigin(focusKey);
  renderPlanWithTransition(changed ? (clean === 'week' ? 'plan-expand' : 'plan-collapse') : '');
  if (changed) syncAppNav(clean === 'week' ? 'push' : 'pop-if-match');
  return true;
}

export function setPlanDayTab(nextTab: 'agenda' | 'hours'): boolean {
  const clean: 'agenda' | 'hours' = nextTab === 'hours' ? 'hours' : 'agenda';
  if (planUi.dayTab === clean) return false;
  if (planUi.selectedBlockId) {
    const selDay = state.days[getPlanSelectedKey()];
    if (!selDay || !selDay.blocks.some((b) => b.id === planUi.selectedBlockId)) {
      planUi.selectedBlockId = null;
    }
  }
  planUi.dayTab = clean;
  invalidateViews(['plan']);
  syncAppNav(clean === 'hours' ? 'push' : 'pop-if-match');
  return true;
}

export function togglePlanHorizon(force: boolean | null = null): boolean {
  const next = typeof force === 'boolean' ? force : !(planUi.horizonOpen !== false);
  if ((planUi.horizonOpen !== false) === next) return next;
  planUi.horizonOpen = next;
  if (shellUi.activeView === 'plan') renderPlanHorizonView(getPlanCursorKey(), activeDateKey);
  else invalidateViews(['plan']);
  return next;
}

export function togglePlanRhythmPicker(force: boolean | null = null): boolean {
  planUi.rhythmOpen = typeof force === 'boolean' ? force : !planUi.rhythmOpen;
  invalidateViews(['plan']);
  return planUi.rhythmOpen;
}

export function togglePlanEvtMore(force: boolean | null = null): boolean {
  if (shellUi.activeView === 'plan') planUi.evtDraftGoalId = null;
  planUi.evtMoreOpen = typeof force === 'boolean' ? force : !planUi.evtMoreOpen;
  if (shellUi.activeView === 'plan' && planUi.eventFormOpen) renderPlanEditors(getPlanSelectedKey());
  else if (shellUi.activeView !== 'plan') invalidateViews(['plan']);
  return planUi.evtMoreOpen;
}

export function setPlanHorizonMonths(months: number): boolean {
  const clean: 3 | 6 | 12 = (months === 3 || months === 12) ? months : 6;
  if (planUi.horizonMonths === clean && planUi.horizonOpen !== false) return false;
  planUi.horizonMonths = clean;
  planUi.horizonOpen = true;
  if (shellUi.activeView === 'plan') renderPlanHorizonView(getPlanCursorKey(), activeDateKey);
  else invalidateViews(['plan']);
  return true;
}

export function togglePlanTools(force: boolean | null = null): boolean {
  planUi.toolsOpen = typeof force === 'boolean' ? force : !planUi.toolsOpen;
  invalidateViews(['plan']);
  return planUi.toolsOpen;
}

export function setPlanStampMode(mode: DayMode | 'reset' | null): boolean {
  if (!ensureWritable()) return false;
  const next: DayMode | 'reset' | null =
    (mode === 'reset' || isOneOf(DAY_MODES, mode)) ? (planUi.stampMode === mode ? null : mode) : null;
  planUi.stampMode = next;
  if (next) planUi.toolsOpen = true;
  invalidateViews(['plan']);
  return true;
}

export function fillOpenPocketWithBlocks(dateKey: IsoDateKey, startMin: number, endMin: number): number {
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
  if (count <= 0) { showToast(`Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached.`); return 0; }
  const goal = getActiveGoal();
  const dom = getActiveDomain();
  const res = storage.mutateDayWith(key, (day, read) => {
    let added = 0;
    for (let i = 0; i < count; i += 1) {
      if (day.blocks.length >= MAX_BLOCKS_PER_DAY) break;
      const blkStart = s + i * stride;
      if (blkStart + focusMin > e) break;
      day.blocks.push({
        id: makeId('blk'), kind: 'focus', state: 'anchored', goalId: goal.id, domainId: dom.id,
        intent: '', posture: read.local.posture, bucket: null,
        plannedStartMin: fromLogicalDayMin(blkStart), plannedMin: focusMin,
        startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
      });
      added += 1;
    }
    return added;
  }, { immediate: true });
  const addedCount = res.mutated ? res.value : 0;
  if (addedCount === 0) return 0;
  invalidateViews(key < activeDateKey ? ['focus', 'plan', 'insights'] : ['focus', 'plan']);
  showToast(`Filled pocket with ${addedCount}× ${focusMin}m ${dom.name} ${addedCount === 1 ? 'block' : 'blocks'}.`);
  return addedCount;
}

export function importIcsText(rawText: string, fileName = 'import.ics'): ImportIcsSummary {
  if (!ensureWritable()) return { added: 0, updated: 0, removed: 0, skipped: 0 };
  const cleanTag = String(fileName || 'import.ics').trim().slice(0, 64) || 'import.ics';
  const parsed = parseIcsText(rawText, cleanTag);
  if (parsed.events.length === 0) {
    showToast('No valid VEVENT entries found in .ics file.');
    return { added: 0, updated: 0, removed: 0, skipped: parsed.skipped };
  }
  const byUid = new Map<string, ReadonlyCalendarEvent>();
  const incomingUids = new Set<string>();
  for (const incoming of parsed.events) { if (incoming?.externalUid) incomingUids.add(incoming.externalUid); }
  const existingIds = new Set<EventId>();
  const removedIdSet = new Set<EventId>();
  const candidateMap = new Map<EventId, ReadonlyCalendarEvent>();
  for (const existing of typedValues(state.calendar)) {
    if (!existing || !existing.id) continue;
    existingIds.add(existing.id);
    if (existing.externalUid) byUid.set(existing.externalUid, existing);
    if (existing.source === 'ics' && (existing.sourceTag || 'import.ics') === cleanTag && existing.externalUid && !incomingUids.has(existing.externalUid)) {
      removedIdSet.add(existing.id);
    } else {
      candidateMap.set(existing.id, existing);
    }
  }
  const updatedIds = new Set<EventId>();
  const newIds = new Set<EventId>();
  let skipped = parsed.skipped;
  const now = Date.now();
  for (const incoming of parsed.events) {
    const existing = incoming.externalUid ? byUid.get(incoming.externalUid) : null;
    if (existing) {
      const merged: CalendarEvent = { ...incoming, id: existing.id, goalId: existing.goalId || null, updatedAt: now };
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
      if (!dropped) continue;
      candidateMap.delete(dropped.id);
      if (existingIds.has(dropped.id)) { removedIdSet.add(dropped.id); updatedIds.delete(dropped.id); }
      else if (newIds.delete(dropped.id)) skipped += 1;
    }
  }
  const touchedIdSet = new Set<EventId>([...updatedIds, ...newIds]);
  const plannedWrites: CalendarEvent[] = [];
  for (const id of touchedIdSet) { const evt = candidateMap.get(id); if (evt) plannedWrites.push(cloneCalendarEvent(evt)); }
  const touchedIds = plannedWrites.map((evt) => evt.id);
  const removedIds = Array.from(removedIdSet);
  const added = newIds.size;
  const updated = updatedIds.size;
  if (touchedIds.length > 0 || removedIds.length > 0) {
    const ok = storage.mutateCalendar((draft) => {
      draft.calendar ||= {};
      for (const id of removedIds) delete draft.calendar[id];
      for (const evt of plannedWrites) draft.calendar[evt.id] = evt;
    }, {
      ...(touchedIds.length > 0 ? { calendarIds: touchedIds } : {}),
      ...(removedIds.length > 0 ? { deletedCalendarIds: removedIds } : {}),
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

export function removeIcsFeed(sourceTag: string): number {
  if (!ensureWritable()) return 0;
  const tag = String(sourceTag || '').trim();
  if (!tag) return 0;
  const toRemove = typedValues(state.calendar)
    .filter((evt) => evt.source === 'ics' && (evt.sourceTag || 'import.ics') === tag)
    .map((evt) => evt.id);
  if (toRemove.length === 0) return 0;
  if (!storage.mutateCalendar((draft) => { for (const id of toRemove) delete draft.calendar[id]; }, { deletedCalendarIds: toRemove, immediate: true })) return 0;
  const closedEditor = Boolean(planUi.editingEventId && toRemove.includes(planUi.editingEventId));
  if (closedEditor) resetPlanEventFormState();
  invalidateViews(['plan', 'focus']);
  if (closedEditor) syncAppNav('pop-if-match');
  showToast(`Removed ${toRemove.length} ${toRemove.length === 1 ? 'event' : 'events'} from ${tag}.`);
  return toRemove.length;
}

export function exportPlanIcs(): number {
  const todayKey = getActiveDateKey();
  const { ics, count } = buildIcsExport(state, { includePlanned: true, includeMilestones: true, fromDate: todayKey });
  const fname = `ekagrapatta-plan-${todayKey}.ics`;
  downloadFile(fname, ics, 'text/calendar;charset=utf-8');
  showToast(`Exported ${count} calendar ${count === 1 ? 'entry' : 'entries'} (${fname}).`);
  return count;
}

export function importPlanIcsFile(file: File | null | undefined): void {
  if (!file || !ensureWritable()) return;
  const reader = new FileReader();
  reader.onload = () => { importIcsText(String(reader.result || ''), file.name || 'import.ics'); };
  reader.onerror = () => { showToast('Could not read .ics file.'); };
  reader.readAsText(file);
}

export function selectPlanDate(dateKey: IsoDateKey, openHours = false, opts: SelectPlanDateOptions = {}): boolean {
  if (!isValidIsoDate(dateKey)) return false;
  const prevMode = planUi.mode;
  const prevDayTab = planUi.dayTab;
  const prevCursor = getPlanCursorKey();
  const hadEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
  checkMidnightRollover();
  flushPendingDayHeadline(true);
  planUi.selectedDateKey = dateKey;
  planUi.cursorDateKey = dateKey;
  resetPlanTransientUi();
  if (openHours) planUi.dayTab = 'hours';
  else if (opts.dayTab === 'agenda' || opts.dayTab === 'hours') planUi.dayTab = opts.dayTab;
  if (opts.selectedBlockId) planUi.selectedBlockId = opts.selectedBlockId;
  const sketchStart = opts.sketchStartMin;
  const hasSketch = typeof sketchStart === 'number' && Number.isInteger(sketchStart) && storage.getMode() !== 'readonly';
  if (hasSketch) {
    planUi.sketchFormOpen = true;
    byInput('plan-sk-start-time').value = formatMinAsClock(clampInt(sketchStart, 0, 1435, 540));
    byInput('plan-sk-duration').value = String(clampInt(state.config.focusMin, 5, 180, 25));
    byInput('plan-sk-intent').value = '';
  }
  const monthChanged = planUi.mode === 'month' && prevMode === 'month' && prevCursor.slice(0, 7) !== dateKey.slice(0, 7);
  const weekChanged = planUi.mode === 'week' && prevMode === 'week' && getWeekDates(prevCursor)[0] !== getWeekDates(dateKey)[0];
  const vt = (monthChanged || weekChanged) ? (dateKey > prevCursor ? 'plan-next' : 'plan-prev') : '';
  const onSettled = hasSketch
    ? (): void => {
        byIdOrNull('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        byIdOrNull('plan-sk-intent')?.focus();
      }
    : (opts.selectedBlockId
        ? (): void => {
            byIdOrNull('plan-day-sheet')?.querySelector?.('.plan-stream-row.is-selected')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
          }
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

export function openPlanForDate(dateKey: IsoDateKey | null | undefined, mode: 'day' | 'week' | 'month' = 'day'): boolean {
  const todayKey = getActiveDateKey();
  const cleanKey = isValidIsoDate(dateKey) ? dateKey : todayKey;
  planUi.selectedDateKey = cleanKey;
  planUi.cursorDateKey = cleanKey;
  if (mode === 'week') planUi.mode = 'week';
  else { planUi.mode = 'month'; planUi.dayTab = mode === 'month' ? 'agenda' : 'hours'; }
  resetPlanTransientUi();
  invalidateViews(['plan']);
  const alreadyPlan = shellUi.activeView === 'plan';
  if (!alreadyPlan) flushPendingDayHeadline(true);
  setWorkspaceView('plan');
  if (alreadyPlan) syncAppNav('push');
  return true;
}

export function shiftPlanPeriod(delta: number): boolean {
  const todayKey = getActiveDateKey();
  flushPendingDayHeadline(true);
  const dir = delta < 0 ? -1 : 1;
  const cur = getPlanCursorKey();
  const hadEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
  let nextKey = cur;
  if (planUi.mode === 'week') {
    nextKey = dateKeyOffset(cur, dir * 7);
    planUi.selectedDateKey = nextKey;
  } else {
    const baseCur = isValidIsoDate(cur) ? cur : todayKey;
    const bp = parseIsoParts(baseCur);
    const baseFirst: IsoDateKey = bp ? formatIsoParts(bp.year, bp.month, 1) : baseCur;
    nextKey = addCivilMonthsClamped(baseFirst, dir) || cur;
    planUi.selectedDateKey = nextKey.slice(0, 7) === todayKey.slice(0, 7) ? todayKey : nextKey;
  }
  planUi.cursorDateKey = nextKey;
  resetPlanTransientUi();
  renderPlanWithTransition(dir > 0 ? 'plan-next' : 'plan-prev');
  syncAppNav(hadEditor ? 'pop-if-match' : 'replace');
  return true;
}

export function jumpPlanToday(): boolean {
  const today = getActiveDateKey();
  flushPendingDayHeadline(true);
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

export function setDateDayMode(dateKey: IsoDateKey | null | undefined, nextMode: DayMode | 'reset' | null): boolean {
  if (!ensureWritable()) return false;
  const cleanKey = isValidIsoDate(dateKey) ? dateKey : getPlanSelectedKey();
  const existing = state.days[cleanKey] || null;
  const scheduledMode = resolveDayRhythm(state, cleanKey, createEmptyDay()).mode;
  const rawReset = nextMode === 'reset' || nextMode === null;
  const requested: DayMode = isOneOf(DAY_MODES, nextMode) ? nextMode : 'standard';
  const toggleOff = !rawReset && existing?.dayMode === requested && !existing.floorPinned;
  const mode: DayMode | null = (rawReset || toggleOff || requested === scheduledMode) ? null : requested;
  if ((existing?.dayMode ?? null) === mode && !existing?.floorPinned) return false;
  const ok = storage.mutateDay(cleanKey, (day, read) => {
    const hasLogged = getInscribedFocusBlocks(day).length > 0;
    day.dayMode = mode;
    day.floorPinned = false;
    day.floorLocked = null;
    if (hasLogged) { const r = resolveDayRhythm(read, cleanKey, day); day.floorLocked = { value: r.floor, unit: r.unit }; }
  }, { immediate: true });
  if (!ok) return false;
  const affectsFocus = cleanKey <= activeDateKey && cleanKey >= dateKeyOffset(activeDateKey, -6);
  invalidateViews(affectsFocus ? ['focus', 'plan', 'insights'] : ['plan', 'insights']);
  showToast(mode === null
    ? `Reset ${formatDateNice(cleanKey, false)} to your scheduled rhythm.`
    : `Set ${formatDateNice(cleanKey, false)} to ${DAY_MODE_META[mode]?.label || 'Standard'}.`);
  return true;
}

export function openCalendarEventEditor(evtId: EventId | null = null, dateKey: IsoDateKey | null = null, opts: { hadEditor?: boolean } = {}): boolean {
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
  planUi.evtMoreOpen = Boolean(existing && (existing.goalId || existing.recurrence || (existing.endDate && existing.endDate !== existing.startDate)));
  byInput('plan-evt-title').value = existing ? existing.title : '';
  bySelect('plan-evt-kind').value = existing && isOneOf(CALENDAR_EVENT_KINDS, existing.kind) ? existing.kind : 'anchor';
  planUi.evtDraftGoalId = (existing?.goalId && findGoalById(existing.goalId)) ? existing.goalId : null;
  if (planUi.evtDraftGoalId === null) bySelect('plan-evt-goal').value = '';
  planUi.evtDraftTimeMode = existing && isOneOf(CALENDAR_TIME_MODES, existing.timeMode) ? existing.timeMode : 'interval';
  byInput('plan-evt-start-date').value = existing ? existing.startDate : selKey;
  byInput('plan-evt-end-date').value = existing ? (existing.endDate || existing.startDate) : selKey;
  byInput('plan-evt-start-time').value = existing && existing.timeMode !== 'allDay' && Number.isInteger(existing.startMin)
    ? formatMinAsClock(Math.min(1439, existing.startMin)) : '10:00';
  byInput('plan-evt-end-time').value = existing && existing.timeMode === 'interval' && Number.isInteger(existing.endMin)
    ? formatMinAsClock(Math.min(1439, existing.endMin)) : '11:00';
  bySelect('plan-evt-repeat').value = existing?.recurrence?.freq || 'none';
  byInput('plan-evt-rec-interval').value = String(existing?.recurrence?.interval || 1);
  byInput('plan-evt-rec-until').value = existing?.recurrence?.until || '';
  planUi.evtRecWeekdays = existing?.recurrence?.byWeekday?.length ? [...existing.recurrence.byWeekday] : [getCivilWeekday(existing ? existing.startDate : selKey)];
  invalidateViews(['plan']);
  if (shellUi.activeView === 'plan') planUi.evtDraftGoalId = null;
  byIdOrNull('plan-event-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  byIdOrNull('plan-evt-title')?.focus();
  syncAppNav(hadEditor ? 'replace' : 'push');
  return true;
}

export function setPlanEventTimeMode(nextMode: CalendarTimeMode): boolean {
  const clean: CalendarTimeMode = isOneOf(CALENDAR_TIME_MODES, nextMode) ? nextMode : 'interval';
  if (planUi.evtDraftTimeMode === clean) return false;
  if (shellUi.activeView === 'plan') planUi.evtDraftGoalId = null;
  planUi.evtDraftTimeMode = clean;
  if (clean === 'point') {
    const st = byInput('plan-evt-start-date').value;
    if (st) byInput('plan-evt-end-date').value = st;
  } else if (clean === 'interval') {
    const sm = parseClockToMin(byInput('plan-evt-start-time').value);
    const em = parseClockToMin(byInput('plan-evt-end-time').value);
    if (sm !== null && (em === null || (byInput('plan-evt-start-date').value === byInput('plan-evt-end-date').value && em <= sm))) {
      byInput('plan-evt-end-time').value = formatMinAsClock(Math.min(1439, sm + 60));
    }
  }
  renderPlanEditors(getPlanSelectedKey());
  return true;
}

export function closeCalendarEventEditor(): void {
  const wasOpen = planUi.eventFormOpen;
  resetPlanEventFormState();
  invalidateViews(['plan']);
  if (wasOpen) { flushPendingRemoteSync(); syncAppNav('pop-if-match'); }
}

export function saveCalendarEvent(): boolean {
  if (!ensureWritable()) return false;
  const title = byInput('plan-evt-title').value.trim().slice(0, 80);
  if (!title) {
    showToast('Enter a title for this calendar event.');
    byId('plan-evt-title').focus();
    return false;
  }
  const rawStartDate = byInput('plan-evt-start-date').value;
  if (!isValidIsoDate(rawStartDate)) {
    showToast('Choose a valid start date.');
    byId('plan-evt-start-date').focus();
    return false;
  }
  const timeMode: CalendarTimeMode = isOneOf(CALENDAR_TIME_MODES, planUi.evtDraftTimeMode) ? planUi.evtDraftTimeMode : 'interval';
  const rawEndDate = byInput('plan-evt-end-date').value;
  const endDate = timeMode === 'point' ? rawStartDate : ((isValidIsoDate(rawEndDate) && rawEndDate >= rawStartDate) ? rawEndDate : rawStartDate);
  let startMin: number | null = null;
  let endMin: number | null = null;
  if (timeMode === 'point') {
    startMin = parseClockToMin(byInput('plan-evt-start-time').value);
    if (startMin === null) { showToast('Enter a valid time (HH:MM).'); return false; }
  } else if (timeMode === 'interval') {
    startMin = parseClockToMin(byInput('plan-evt-start-time').value);
    endMin = parseClockToMin(byInput('plan-evt-end-time').value);
    if (startMin === null || endMin === null) { showToast('Enter valid start and end times (HH:MM).'); return false; }
    if (rawStartDate === endDate && endMin <= startMin) endMin = startMin >= 1439 ? 1440 : Math.min(1439, startMin + 30);
  }
  const rawKind = bySelect('plan-evt-kind').value;
  const kind: CalendarEventKind = isOneOf(CALENDAR_EVENT_KINDS, rawKind) ? rawKind : 'anchor';
  const editId = planUi.editingEventId;
  if (!editId && Object.keys(state.calendar || {}).length >= MAX_CALENDAR_EVENTS) {
    showToast(`Calendar limit of ${MAX_CALENDAR_EVENTS} entries reached.`);
    return false;
  }
  const prevEvt = editId ? (state.calendar?.[editId] || null) : null;
  const evtId = prevEvt ? prevEvt.id : makeId('evt');
  const repFreq = bySelect('plan-evt-repeat').value;
  let recurrence: RecurrenceRule | null = null;
  if (repFreq === 'daily' || repFreq === 'weekly' || repFreq === 'monthly' || repFreq === 'yearly') {
    const rawUntil = byInput('plan-evt-rec-until').value;
    const until = (isValidIsoDate(rawUntil) && rawUntil >= rawStartDate) ? rawUntil : null;
    const byWeekday = repFreq === 'weekly'
      ? (planUi.evtRecWeekdays.length > 0 ? [...planUi.evtRecWeekdays].sort((a, b) => a - b) : [getCivilWeekday(rawStartDate)]) : [];
    recurrence = sanitizeRecurrence({
      freq: repFreq, interval: clampInt(byInput('plan-evt-rec-interval').value, 1, 12, 1),
      byWeekday, until, exDates: prevEvt?.recurrence?.exDates ? [...prevEvt.recurrence.exDates] : []
    });
  }
  const parsedGoalId = parseEntityId<GoalId>(bySelect('plan-evt-goal').value);
  const linkedGoal = parsedGoalId ? findGoalById(parsedGoalId) : null;
  const goalId: GoalId | null = linkedGoal ? linkedGoal.id : null;
  const base = {
    id: evtId, title, kind, startDate: rawStartDate, endDate, recurrence, goalId,
    source: prevEvt?.source === 'ics' ? ('ics' as const) : ('local' as const),
    externalUid: prevEvt?.externalUid || null, sourceTag: prevEvt?.sourceTag || null, updatedAt: Date.now()
  };
  const rec: CalendarEvent = timeMode === 'point'
    ? { ...base, timeMode: 'point', startMin: startMin ?? 540, endMin: null }
    : (timeMode === 'interval'
        ? { ...base, timeMode: 'interval', startMin: startMin ?? 540, endMin: endMin ?? 600 }
        : { ...base, timeMode: 'allDay', startMin: null, endMin: null });
  const ok = storage.mutateCalendarEvent(evtId, () => rec, { immediate: true });
  if (!ok) return false;
  resetPlanEventFormState();
  const curSel = getPlanSelectedKey();
  const keepsCurSel = rec.recurrence
    ? (curSel >= rawStartDate && (!rec.recurrence.until || curSel <= rec.recurrence.until))
    : (curSel >= rawStartDate && curSel <= endDate);
  if (!keepsCurSel) { planUi.selectedDateKey = rawStartDate; planUi.cursorDateKey = rawStartDate; }
  invalidateViews(['plan', 'focus']);
  flushPendingRemoteSync();
  syncAppNav('pop-if-match');
  showToast(editId ? `Updated "${title}".` : `Added "${title}" to calendar.`);
  return true;
}

export function skipCalendarEventOccurrence(evtId: EventId, occDate: IsoDateKey): boolean {
  if (!ensureWritable() || !isValidIsoDate(occDate)) return false;
  const existing = state.calendar?.[evtId];
  if (!existing || !existing.recurrence || (existing.recurrence.exDates || []).includes(occDate)) return false;
  const title = existing.title;
  if (!storage.mutateCalendarEvent(evtId, (tgt) => {
    if (!tgt?.recurrence) return undefined;
    tgt.recurrence.exDates ||= [];
    if (!tgt.recurrence.exDates.includes(occDate) && tgt.recurrence.exDates.length < 200) {
      tgt.recurrence.exDates.push(occDate);
      tgt.updatedAt = Date.now();
      return tgt;
    }
    return undefined;
  }, { immediate: true })) return false;
  invalidateViews(['plan', 'focus']);
  showToast(`Skipped "${title}" on ${formatDateNice(occDate, false)}.`);
  return true;
}

export function deleteCalendarEvent(evtId: EventId): boolean {
  if (!ensureWritable()) return false;
  const existing = state.calendar?.[evtId];
  if (!existing) return false;
  const title = existing.title;
  const ok = storage.mutateCalendarEvent(evtId, () => null, { immediate: true });
  if (!ok) return false;
  const closedEditor = planUi.editingEventId === evtId;
  if (closedEditor) resetPlanEventFormState();
  invalidateViews(['plan', 'focus']);
  if (closedEditor) syncAppNav('pop-if-match');
  showToast(`Removed "${title}" from calendar.`);
  return true;
}

export function openPlanSketchEditor(startMin: number | null = null, dateKey: IsoDateKey | null = null, editBlockId: BlockId | null = null): boolean {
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
    const existing = (state.days[selKey]?.blocks || []).find(
      (b): b is PlannedFocusBlock => b.kind === 'focus' && b.id === editBlockId && (b.state === 'anchored' || b.state === 'bead')
    );
    if (!existing) return false;
    planUi.selectedDateKey = selKey;
    planUi.sketchFormOpen = true;
    resetPlanEventFormState();
    planUi.editingBlockId = existing.id;
    planUi.sketchDraftKind = existing.state === 'bead' ? 'bead' : 'anchored';
    planUi.sketchDraftBucket = isOneOf(BLOCK_BUCKETS, existing.bucket) ? existing.bucket : 'anytime';
    byInput('plan-sk-start-time').value = formatMinAsClock(existing.state === 'anchored' ? existing.plannedStartMin : defaultStart);
    byInput('plan-sk-duration').value = String(clampInt(existing.plannedMin, 5, 180, 25));
    byInput('plan-sk-intent').value = existing.intent || '';
    invalidateViews(['plan']);
    byIdOrNull('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    byIdOrNull(existing.state === 'bead' ? 'plan-sk-bucket-select' : 'plan-sk-start-time')?.focus();
    syncAppNav(hadEditor ? 'replace' : 'push');
    return true;
  }
  planUi.selectedDateKey = selKey;
  planUi.sketchFormOpen = true;
  resetPlanEventFormState();
  planUi.editingBlockId = null;
  planUi.sketchDraftKind = 'anchored';
  planUi.sketchDraftBucket = 'anytime';
  const nextSkStart = (typeof startMin === 'number' && Number.isInteger(startMin))
    ? clampInt(startMin, 0, 1435, defaultStart) : defaultStart;
  byInput('plan-sk-start-time').value = formatMinAsClock(nextSkStart);
  byInput('plan-sk-duration').value = String(clampInt(state.config.focusMin, 5, 180, 25));
  byInput('plan-sk-intent').value = '';
  invalidateViews(['plan']);
  byIdOrNull('plan-sketch-editor')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  byIdOrNull('plan-sk-intent')?.focus();
  syncAppNav(hadEditor ? 'replace' : 'push');
  return true;
}

export function closePlanSketchEditor(): void {
  const wasOpen = planUi.sketchFormOpen;
  resetPlanSketchFormState();
  invalidateViews(['plan']);
  if (wasOpen) { flushPendingRemoteSync(); syncAppNav('pop-if-match'); }
}

export function savePlanSketch(): boolean {
  if (!ensureWritable()) return false;
  const key = getPlanSelectedKey();
  const editId = planUi.editingBlockId;
  const isBead = planUi.sketchDraftKind === 'bead';
  const rawBucket = bySelect('plan-sk-bucket-select').value;
  const bucket: BlockBucket = isOneOf(BLOCK_BUCKETS, rawBucket) ? rawBucket : (planUi.sketchDraftBucket || 'anytime');
  const res = upsertPlannedBlock({
    dateKey: key, kindMode: isBead ? 'bead' : 'anchored', bucket,
    startRaw: byInput('plan-sk-start-time').value, durRaw: byInput('plan-sk-duration').value,
    intentRaw: byInput('plan-sk-intent').value, editId,
    startFocusId: 'plan-sk-start-time', durFocusId: 'plan-sk-duration'
  });
  if (!res) return false;
  resetPlanSketchFormState(true);
  planUi.selectedBlockId = res.savedId;
  invalidateViews(key < activeDateKey ? ['plan', 'focus', 'insights'] : ['plan', 'focus']);
  flushPendingRemoteSync();
  syncAppNav('pop-if-match');
  const startLbl = res.snappedStart !== null ? formatPlannedStartLabel(res.snappedStart) : '';
  showToast(res.isBead
    ? (editId ? `Updated unscheduled item (${getBucketLabel(res.bucket)}).` : `Added ${res.durMin}m unscheduled item on ${formatDateNice(key, false)} (${getBucketLabel(res.bucket)}).`)
    : (editId ? `Updated planned block (${startLbl}).` : `Planned ${res.durMin}m on ${formatDateNice(key, false)} at ${startLbl}.`));
  return true;
}

export function removePlanDateBlock(dateKey: IsoDateKey | null | undefined, blockId: BlockId): boolean {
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
