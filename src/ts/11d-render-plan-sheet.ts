/* =========================================================================
 * 5D. PLAN DAY SHEET, HOURS STUDIO, EDITORS & ROOT PLAN ORCHESTRATOR
 * ========================================================================= */
import {
  CALENDAR_TIME_MODES,
  DAY_MODE_META,
  WEEKDAYS
} from './01-constants';
import {
  formatDateNice,
  formatDayWindowSpan,
  formatDurationCompact,
  formatFloorRatio,
  formatLogicalClock,
  formatMinAsClock,
  formatTimeFromTs,
  getCivilWeekday,
  isOneOf,
  isValidIsoDate,
  isValidRating,
  timestampToLocalDayMin,
  toLogicalDayMin
} from './02a-utils-pure';
import {
  buildRatingPills,
  byButton,
  byId,
  byIdOrNull,
  byInput,
  bySelect,
  el,
  setActiveTab,
  shouldDeferDomRefresh
} from './02b-dom';
import {
  isGoalTerminal,
  sanitizeAccentToken,
  sanitizeDayCutoff
} from './03-schema';
import {
  activeDateKey,
  findGoalById,
  resolveBlockLabels,
  state
} from './03a-store';
import {
  computeOpenPockets,
  getImportedIcsFeeds
} from './03b-calendar';
import {
  diaryNoteKey,
  getActiveDomain,
  getActiveGoal,
  getDayProjection,
  getDaylineEventSpans,
  getWarmPauseCuesForDate,
  orderedGoalsList
} from './03c-selectors';
import {
  noteRepo,
  storage
} from './05c-storage-engine';
import {
  focusUi,
  planUi,
  shellUi
} from './06-runtime';
import { isBlockLiveActive } from './07-timer';
import {
  buildDaylineRenderContext,
  formatPlannedStartLabel,
  getBucketLabel,
  getNowLocalMin,
  isPlannedSketchPassed,
  markPlanPulseRendered,
  registerPlanPulseHandler,
  renderDaylineSvg,
  sortPlannedBlocks,
  syncBlockComposerFields,
  syncDaylineRibbonScroll,
  syncDurPresetChips
} from './08a-dayline';
import type {
  DaylineRenderContext,
  DaylineWindow
} from './08a-dayline';
import {
  formatPlanPeriodTitle,
  getCalendarKindLabel,
  getMonthGridDates,
  getPlanCursorKey,
  getPlanSelectedKey,
  getWeekDates,
  pulsePlanWeekTodayRow,
  renderPlanHorizonView,
  renderPlanMonthView,
  renderPlanWeekView
} from './11c-render-plan-views';
import type {
  BeadFocusBlock,
  BlockBucket,
  CalendarOccurrence,
  DayProjection,
  InscribedFocusBlock,
  IsoDateKey,
  PlannedFocusBlock,
  RestBlock
} from './types/index';

type PlanStreamItem =
  | { kind: 'event'; sortMin?: number; order?: number; timeLbl: string; evt: CalendarOccurrence }
  | { kind: 'planned'; sortMin?: number; order?: number; timeLbl: string; blk: PlannedFocusBlock }
  | { kind: 'bead'; sortMin?: number; order?: number; timeLbl?: string; blk: BeadFocusBlock }
  | { kind: 'inscribed'; sortMin?: number; order?: number; timeLbl: string; blk: InscribedFocusBlock; idx: number }
  | { kind: 'rest'; sortMin?: number; order?: number; timeLbl: string; rBlk: RestBlock };

export interface RenderPlanSheetOptions {
  pulseOnly?: boolean;
  wakeNonInput?: boolean;
  proj?: DayProjection;
}

export interface PlanStudioWindowResult {
  ctx: DaylineRenderContext;
  cut: number;
  floorMin: number;
  maxEnd: number;
  win: DaylineWindow;
}

function buildPlanAgendaItems(
  dateKey: IsoDateKey,
  proj: DayProjection
): { timed: PlanStreamItem[]; beads: BeadFocusBlock[] } {
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const timed: Array<PlanStreamItem & { sortMin: number; order: number }> = [];

  for (const evt of proj.events) {
    let sortMin = -100;
    let timeLbl = 'All day';
    if (evt.timeMode === 'point' && Number.isInteger(evt.startMin)) {
      sortMin = toLogicalDayMin(evt.startMin, cut);
      timeLbl = `◇ ${formatMinAsClock(evt.startMin)}`;
    } else if (evt.timeMode === 'interval' && Number.isInteger(evt.startMin)) {
      sortMin = toLogicalDayMin(evt.startMin, cut);
      timeLbl = formatMinAsClock(evt.startMin);
    }
    timed.push({ kind: 'event', sortMin, order: 0, timeLbl, evt });
  }

  for (const blk of sortPlannedBlocks(proj.plannedBlocks, cut)) {
    if (blk.state !== 'anchored') continue;
    const pStart = blk.plannedStartMin;
    const hasStart = typeof pStart === 'number' && Number.isInteger(pStart);
    const sortMin = hasStart ? toLogicalDayMin(pStart, cut) : 1900;
    timed.push({
      kind: 'planned',
      sortMin,
      order: 1,
      timeLbl: hasStart ? formatPlannedStartLabel(pStart, cut) : 'Planned',
      blk
    });
  }

  proj.inscribedBlocks.forEach((blk, idx) => {
    const startTs = blk.startAt || blk.endAt;
    const rawMin = startTs ? timestampToLocalDayMin(startTs, dateKey, cut) : null;
    timed.push({
      kind: 'inscribed',
      sortMin: rawMin !== null ? rawMin : (1920 + idx),
      order: 2,
      timeLbl: formatTimeFromTs(startTs) || 'Done',
      blk,
      idx
    });
  });

  for (const rBlk of (proj.restBlocks || [])) {
    const startTs = rBlk.startAt || rBlk.endAt;
    const rawMin = startTs ? timestampToLocalDayMin(startTs, dateKey, cut) : null;
    timed.push({
      kind: 'rest',
      sortMin: rawMin !== null ? rawMin : 1950,
      order: 3,
      timeLbl: formatTimeFromTs(startTs) || 'Rest',
      rBlk
    });
  }

  timed.sort((a, b) => (a.sortMin - b.sortMin) || (a.order - b.order));
  return { timed, beads: proj.unscheduledBlocks || [] };
}

function buildPlanStreamRow(
  item: PlanStreamItem,
  dateKey: IsoDateKey,
  isToday: boolean,
  readOnly: boolean,
  nowMin: number | null = null
): HTMLDivElement {
  if (item.kind === 'event') {
    const evt = item.evt;
    const g = evt.goalId ? findGoalById(evt.goalId) : null;
    const acc = g ? sanitizeAccentToken(g.accentToken, g.kind) : 'slate';
    const subBits = [getCalendarKindLabel(evt.kind)];
    if (evt.timeMode === 'interval' && Number.isInteger(evt.endMin)) {
      subBits.push(`until ${formatMinAsClock(evt.endMin)}`);
    } else if (evt.endDate && evt.endDate !== evt.startDate) {
      subBits.push(`${evt.startDate} → ${evt.endDate}`);
    }
    if (g) subBits.push(g.name);
    if (evt.recurrence) subBits.push(`↻ ${evt.recurrence.freq}`);
    return el('div', { className: 'plan-stream-row', dataset: { accent: acc } },
      el('div', { className: 'plan-stream-main' },
        el('span', { className: 'plan-stream-time mono' }, item.timeLbl),
        el('div', { className: 'plan-stream-copy' },
          el('div', { className: 'plan-item-title', title: evt.title }, evt.title),
          el('div', { className: 'plan-item-sub mono' }, subBits.join(' · '))
        ),
        el('div', { className: 'plan-stream-end' },
          evt.recurrence && el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planSkipOccEvt: evt.id, planSkipOccDate: evt.occurrenceDate || dateKey }, title: `Skip only ${evt.occurrenceDate || dateKey}` }, 'Skip'),
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planEditEvent: evt.id } }, 'Edit'),
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planDeleteEvent: evt.id }, 'aria-label': `Remove event ${evt.title}` }, '×')
        )
      )
    );
  }

  if (item.kind === 'planned' || item.kind === 'bead') {
    const blk = item.blk;
    const labels = resolveBlockLabels(blk);
    const headline = blk.intent || labels.domainName;
    const isSel = planUi.selectedBlockId === blk.id;
    const isBead = blk.state === 'bead';
    const live = isToday && isBlockLiveActive(blk.id);
    const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
    const curMin = (typeof nowMin === 'number' && Number.isFinite(nowMin)) ? nowMin : getNowLocalMin(Date.now(), cut);
    const passed = isToday && !isBead && !live && isPlannedSketchPassed(blk, dateKey, activeDateKey, curMin, cut);
    const shortBuckets: Record<BlockBucket, string> = { morning: 'Morn', afternoon: 'Aftn', evening: 'Eve', anytime: 'Any' };
    const timeLbl = isBead ? `○ ${shortBuckets[blk.bucket] || 'Any'}` : (item.timeLbl || 'Planned');
    return el('div', { className: 'plan-stream-row is-planned' + (isSel ? ' is-selected' : '') + (passed ? ' is-passed' : ''), dataset: { accent: labels.accentToken } },
      el('div', { className: 'plan-stream-main' },
        el('span', { className: 'plan-stream-time mono' }, timeLbl),
        el('div', { className: 'plan-stream-copy' },
          el('div', { className: 'plan-item-title', title: headline }, headline),
          el('div', { className: 'plan-item-sub mono' }, `${blk.plannedMin}m · ${isBead ? getBucketLabel(blk.bucket) : (passed ? 'Earlier' : 'Planned')} · ${labels.goalName}`)
        ),
        live
          ? el('span', { className: 'tag-pill tag-domain' }, 'Active')
          : el('div', { className: 'plan-stream-end' },
              isToday && el('button', { type: 'button', className: 'btn-sage-soft btn-xs', disabled: readOnly, dataset: { planLoadFocus: blk.id } }, 'Focus'),
              passed && el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planShiftBlockId: blk.id }, title: 'Shift forward to the next 5-minute mark' }, 'Shift'),
              isBead && el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planPinBlockId: blk.id, planDate: dateKey } }, 'Pin'),
              el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planEditBlockId: blk.id, planDate: dateKey } }, 'Edit'),
              el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planDelBlockId: blk.id, planDate: dateKey }, 'aria-label': `Remove planned ${headline}` }, '×')
            )
      )
    );
  }

  if (item.kind === 'inscribed') {
    const { blk, idx } = item;
    const labels = resolveBlockLabels(blk);
    const headline = blk.intent || labels.domainName;
    const isSel = planUi.selectedBlockId === blk.id;
    const rowKey = `${dateKey}:${blk.id}`;
    const armed = focusUi.confirmDeleteSessionKey === rowKey;
    return el('div', {
      className: 'plan-stream-row is-clickable' + (isSel ? ' is-selected' : ''),
      role: 'button',
      tabIndex: 0,
      'aria-expanded': String(isSel),
      dataset: { accent: labels.accentToken, planSelectBlock: blk.id }
    },
      el('div', { className: 'plan-stream-main' },
        el('span', { className: 'plan-stream-time mono' }, item.timeLbl),
        el('div', { className: 'plan-stream-copy' },
          el('div', { className: 'plan-item-title', title: headline }, headline),
          el('div', { className: 'plan-item-sub mono' }, `${labels.goalName} · ${labels.domainName}${isValidRating(blk.rating) ? ` · ${blk.rating}/5` : ''}`)
        ),
        el('span', { className: 'plan-stream-dur mono' }, `${blk.actualMin}m`)
      ),
      isSel && el('div', { className: 'plan-rate-row between-wrap gap-xs' },
        el('div', { className: 'rating-pills row gap-xs', role: 'group', 'aria-label': `Rate ${headline} session 1 to 5` },
          ...buildRatingPills(blk.rating, 'planRateVal', { planRateDate: dateKey, planRateIdx: String(idx) }, readOnly)
        ),
        el('button', {
          type: 'button',
          className: armed ? 'btn-terra-soft btn-xs' : 'btn-ghost btn-xs',
          disabled: readOnly,
          dataset: { planDelSessIdx: String(idx), planDelSessKey: rowKey, planDelSessDate: dateKey },
          'aria-label': armed ? `Confirm remove ${blk.actualMin}m ${headline} session` : `Remove ${blk.actualMin}m ${headline} session`
        }, armed ? 'Remove?' : 'Remove')
      )
    );
  }

  const rBlk = item.rBlk;
  const restTitle = rBlk.intent || 'Screen-free rest';
  const isSel = planUi.selectedBlockId === rBlk.id;
  return el('div', { className: 'plan-stream-row is-rest' + (isSel ? ' is-selected' : ''), dataset: { accent: 'sage' } },
    el('div', { className: 'plan-stream-main' },
      el('span', { className: 'plan-stream-time mono' }, item.timeLbl),
      el('div', { className: 'plan-stream-copy' },
        el('div', { className: 'plan-item-title', title: restTitle }, restTitle),
        el('div', { className: 'plan-item-sub mono' }, `${rBlk.actualMin}m screen-free rest`)
      ),
      el('button', {
        type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly,
        dataset: { planDelRestId: rBlk.id, planDate: dateKey },
        'aria-label': `Remove ${rBlk.actualMin}m ${restTitle} rest spacer`
      }, '×')
    )
  );
}

function buildPlanStudioSelectionCard(
  dateKey: IsoDateKey,
  proj: DayProjection,
  isToday: boolean,
  readOnly: boolean,
  nowMin: number | null = null
): HTMLDivElement | null {
  const selId = planUi.selectedBlockId;
  if (!selId) return null;
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const planned = proj.plannedBlocks.find((b) => b.id === selId);
  if (planned) {
    if (planned.state === 'bead') {
      return buildPlanStreamRow({ kind: 'bead', blk: planned }, dateKey, isToday, readOnly, nowMin);
    }
    const pStart = planned.plannedStartMin;
    const timeLbl = (typeof pStart === 'number' && Number.isInteger(pStart)) ? formatPlannedStartLabel(pStart, cut) : 'Planned';
    return buildPlanStreamRow({ kind: 'planned', timeLbl, blk: planned }, dateKey, isToday, readOnly, nowMin);
  }
  const insIdx = proj.inscribedBlocks.findIndex((b) => b.id === selId);
  if (insIdx >= 0) {
    const blk = proj.inscribedBlocks[insIdx];
    if (!blk) return null;
    return buildPlanStreamRow({
      kind: 'inscribed',
      timeLbl: formatTimeFromTs(blk.startAt || blk.endAt) || 'Done',
      blk,
      idx: insIdx
    }, dateKey, isToday, readOnly);
  }
  const rBlk = (proj.restBlocks || []).find((b) => b.id === selId);
  if (rBlk) {
    return buildPlanStreamRow({
      kind: 'rest',
      timeLbl: formatTimeFromTs(rBlk.startAt || rBlk.endAt) || 'Rest',
      rBlk
    }, dateKey, isToday, readOnly);
  }
  return null;
}

export function renderPlanDaySheet(
  dateKey: IsoDateKey,
  mode: 'month' | 'week',
  opts: RenderPlanSheetOptions = {}
): void {
  const pulseOnly = Boolean(opts?.pulseOnly);
  const wakeNonInput = Boolean(opts?.wakeNonInput);
  const proj = opts?.proj || getDayProjection(state, dateKey);
  const sum = proj.summary;
  const rhythm = proj.rhythm;
  const floor = proj.floor;
  const unit = proj.floorUnit;
  const dayMode = proj.dayMode;
  const readOnly = storage.getMode() === 'readonly';
  const isToday = dateKey === activeDateKey;
  const isPastOrToday = dateKey <= activeDateKey;
  const met = proj.floorMet;
  const isRestDay = proj.isZeroRest;
  const isHours = planUi.dayTab === 'hours';
  const plannedCount = proj.plannedBlocks.length;

  if (!pulseOnly) {
    const floorText = isRestDay
      ? 'Rest Day · 0 floor'
      : (floor === 0
          ? `${DAY_MODE_META[dayMode]?.label || 'Light'} · 0 floor`
          : `${formatFloorRatio(proj.floorDone, floor, unit)} floor`);
    const actualText = (unit !== 'minutes' && sum.focusMinutes > 0)
      ? `${floorText} · ${formatDurationCompact(sum.focusMinutes)}`
      : floorText;
    const schedParts: string[] = [];
    if (plannedCount > 0) schedParts.push(`${plannedCount} planned`);
    if (proj.events.length > 0) schedParts.push(`${proj.events.length} ${proj.events.length === 1 ? 'event' : 'events'}`);
    const metaNodes: HTMLElement[] = [
      el('span', { className: met ? 'plan-day-meta-met' : '' }, actualText)
    ];
    if (schedParts.length > 0) metaNodes.push(el('span', null, schedParts.join(' · ')));

    byId('plan-sheet-head').replaceChildren(
      el('div', { className: 'min-w-0 flex-1' },
        el('div', { className: 'plan-day-title-row' },
          el('h3', { className: 'plan-day-title' }, formatDateNice(dateKey, true)),
          isToday && el('span', { className: 'plan-today-tag' }, 'Today')
        ),
        el('div', { className: 'plan-day-meta mono' }, ...metaNodes)
      ),
      el('div', { className: 'plan-sheet-head-end' },
        el('div', { className: 'dl-mode-seg', role: 'tablist', 'aria-label': 'Day workspace view' },
          el('button', {
            type: 'button',
            className: 'dl-mode-btn' + (!isHours ? ' is-active' : ''),
            role: 'tab', tabIndex: !isHours ? 0 : -1,
            'aria-selected': String(!isHours), 'aria-controls': 'plan-agenda-pane',
            dataset: { planDayTab: 'agenda' }
          }, 'Agenda'),
          el('button', {
            type: 'button',
            className: 'dl-mode-btn' + (isHours ? ' is-active' : ''),
            role: 'tab', tabIndex: isHours ? 0 : -1,
            'aria-selected': String(isHours), 'aria-controls': 'plan-hours-pane',
            dataset: { planDayTab: 'hours' }
          }, 'Hours')
        )
      )
    );

    const dowKey = isValidIsoDate(dateKey) ? String(getCivilWeekday(dateKey)) : '';
    const dowName = dowKey ? (WEEKDAYS.find((w) => w.key === dowKey)?.name || '') : '';
    const hasExplicitOverride = Boolean(proj.day.dayMode !== null || rhythm.isPinned);
    const modeMeta = DAY_MODE_META[dayMode] || DAY_MODE_META.standard;
    const srcParts: string[] = [];
    if (rhythm.isPinned) srcParts.push('Pinned for this day');
    else if (rhythm.modeSource === 'day') srcParts.push('Custom day override');
    else srcParts.push(`From ${dowName || 'weekly'} schedule`);
    if (rhythm.season) srcParts.push(rhythm.season.name);

    const barNodes: HTMLElement[] = [
      el('div', { className: 'plan-sheet-bar-row' },
        el('button', {
          type: 'button',
          className: 'plan-rhythm-pill' + (hasExplicitOverride ? ' is-custom' : '') + (planUi.rhythmOpen ? ' is-open' : ''),
          'aria-expanded': String(Boolean(planUi.rhythmOpen)),
          dataset: { planToggleRhythm: '1' },
          title: `Day Rhythm: ${modeMeta.label} (${srcParts.join(' · ')})`
        }, `${modeMeta.glyph} ${modeMeta.label} ${planUi.rhythmOpen ? '▴' : '▾'}`),
        el('div', { className: 'plan-quick-actions' },
          el('button', { type: 'button', className: 'plan-act-btn' + (planUi.sketchFormOpen ? ' is-active' : ''), disabled: readOnly, dataset: { planAddSketch: dateKey } }, '+ Block'),
          el('button', { type: 'button', className: 'plan-act-btn' + (planUi.eventFormOpen ? ' is-active' : ''), disabled: readOnly, dataset: { planAddEvent: dateKey } }, '+ Event'),
          isPastOrToday && el('button', { type: 'button', className: 'plan-act-btn', disabled: readOnly, dataset: { planLogDate: dateKey }, title: `Log an offline focus session on ${dateKey}` }, '+ Log')
        )
      )
    ];
    if (planUi.rhythmOpen) {
      barNodes.push(el('div', { className: 'plan-rhythm-drawer col' },
        el('div', { className: 'seg-tabs', role: 'group', 'aria-label': `Day rhythm for ${dateKey}` },
          el('button', { type: 'button', className: 'seg-tab' + (dayMode === 'standard' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(dayMode === 'standard'), dataset: { planDayMode: 'standard', planDate: dateKey } }, 'Standard'),
          el('button', { type: 'button', className: 'seg-tab' + (dayMode === 'sprint' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(dayMode === 'sprint'), dataset: { planDayMode: 'sprint', planDate: dateKey } }, 'Sprint'),
          el('button', { type: 'button', className: 'seg-tab' + (dayMode === 'light' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(dayMode === 'light'), dataset: { planDayMode: 'light', planDate: dateKey } }, 'Light'),
          el('button', { type: 'button', className: 'seg-tab' + (dayMode === 'rest' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(dayMode === 'rest'), dataset: { planDayMode: 'rest', planDate: dateKey } }, 'Rest')
        ),
        el('div', { className: 'between-wrap gap-xs' },
          el('p', { className: 'plan-mode-sub' }, srcParts.join(' · ')),
          hasExplicitOverride && el('button', { type: 'button', className: 'btn-link', disabled: readOnly, dataset: { planDayMode: 'reset', planDate: dateKey } }, 'Use Schedule')
        )
      ));
    }
    byId('plan-sheet-bar').replaceChildren(...barNodes);
  }

  const agendaPane = byId('plan-agenda-pane');
  const hoursPane = byId('plan-hours-pane');
  agendaPane.hidden = isHours;
  hoursPane.hidden = !isHours;

  if (isHours) {
    renderPlanHoursStudio(dateKey, proj, isToday, readOnly, { pulseOnly, wakeNonInput });
  } else {
    const nodes: HTMLElement[] = [];
    const ctx = buildDaylineRenderContext(dateKey, proj, state);
    const evSpans = (mode !== 'week' || dateKey >= activeDateKey) ? getDaylineEventSpans(state, dateKey, proj) : [];
    const pockets = dateKey >= activeDateKey
      ? computeOpenPockets(dateKey, proj.day, evSpans, ctx.win, {
          cutoffMin: sanitizeDayCutoff(state.config.dayCutoffMin),
          focusMin: state.config.focusMin,
          restMin: state.config.restMin,
          liveSeg: ctx.liveSeg,
          spillover: ctx.spillover,
          minStartMin: isToday ? Math.ceil(ctx.nowMin / 5) * 5 : ctx.win.startMin
        })
      : [];

    if (mode !== 'week') {
      nodes.push(el('div', { className: 'dl-ribbon-shell' },
        el('div', { className: 'dl-svg-scroll' },
          renderDaylineSvg({
            stateRef: state, dateKey, projection: proj, density: 'ribbon',
            interactive: !readOnly, selectedId: planUi.selectedBlockId,
            eventSpans: evSpans, pockets, ...ctx
          })
        ),
        el('div', { className: 'dl-ribbon-foot' },
          el('span', { className: 'mono', dataset: { planRibbonNote: '1' } }, formatDayWindowSpan(ctx.win.startMin, ctx.win.endMin)),
          el('span', null, readOnly ? 'Read-only' : 'Tap hour to plan · drag to move')
        )
      ));
    }

    nodes.push(el('div', { className: 'plan-inline-slot', dataset: { planSlot: 'editor' } }));

    const resumeCues = getWarmPauseCuesForDate(state, dateKey, activeDateKey);
    if (resumeCues.length > 0) {
      nodes.push(el('div', { className: 'plan-sub-sec' },
        el('span', { className: 'kicker' }, 'Warm Pause Handoffs'),
        el('div', { className: 'col gap-xs' }, ...resumeCues.map((rc) =>
          el('div', { className: 'plan-resume-card', dataset: { accent: rc.accentToken } },
            el('p', { className: 'plan-resume-title' }, rc.isOverdueDue
              ? `Ready to resume ${rc.goalName}? (target ${formatDateNice(rc.resumeDate, false)})`
              : `Ready to resume ${rc.goalName}?`),
            rc.note && el('p', { className: 'plan-resume-note' }, rc.note),
            el('div', { className: 'row-wrap gap-xs' },
              el('button', { type: 'button', className: 'btn-sage btn-xs', disabled: readOnly, dataset: { planResumeGoal: rc.goalId } }, 'Resume Focus'),
              rc.lastDomainId && el('button', { type: 'button', className: 'btn-sage-soft btn-xs', dataset: { planResumeNote: rc.goalId } }, `Open ${rc.lastDomainName} Note`),
              el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { planManageGoal: rc.goalId } }, 'Manage')
            )
          )
        ))
      ));
    }

    const nonResumeCues = proj.cues.filter((c) => c.kind !== 'resume' && c.kind !== 'point');
    if (nonResumeCues.length > 0) {
      nodes.push(el('div', { className: 'plan-cue-list' },
        ...nonResumeCues.map((c) => {
          const prefix = c.kind === 'target' ? '◆ Target: ' : (c.edge === 'end' ? '▸ Phase ends: ' : '▸ Phase: ');
          return el('span', { className: 'plan-cue-pill', dataset: { accent: c.accentToken || 'sage' } }, `${prefix}${c.label}`);
        })
      ));
    }

    const { timed, beads } = buildPlanAgendaItems(dateKey, proj);
    if (timed.length > 0) {
      nodes.push(el('div', { className: 'plan-stream' },
        ...timed.map((item) => buildPlanStreamRow(item, dateKey, isToday, readOnly, ctx.nowMin))
      ));
    }
    if (beads.length > 0) {
      nodes.push(el('div', { className: 'plan-sub-sec' },
        el('span', { className: 'kicker' }, `Unscheduled (${beads.length})`),
        el('div', { className: 'plan-stream' },
          ...beads.map((blk) => buildPlanStreamRow({ kind: 'bead', blk }, dateKey, isToday, readOnly))
        )
      ));
    }

    if (timed.length === 0 && beads.length === 0 && !planUi.eventFormOpen && !planUi.sketchFormOpen) {
      nodes.push(el('div', { className: 'plan-empty' },
        el('p', { className: 'plan-empty-title' }, isRestDay
          ? 'Protected rest day'
          : (dateKey >= activeDateKey ? 'Open day — nothing scheduled yet' : 'Quiet day — no blocks logged')),
        el('p', { className: 'plan-empty-sub' }, dateKey >= activeDateKey
          ? 'Tap an hour on the timeline or use + Block / + Event above.'
          : 'Use + Log to record an offline focus session or open Diary below.')
      ));
    }

    if (pockets.length > 0) {
      nodes.push(el('div', { className: 'plan-sub-sec' },
        el('span', { className: 'kicker' }, pockets.length === 1 ? 'Open Runway' : `Open Runway (${pockets.length})`),
        el('div', { className: 'col gap-xs' }, ...pockets.slice(0, 3).map((pk) =>
          el('div', { className: 'plan-pocket-row' },
            el('div', { className: 'min-w-0 flex-1' },
              el('div', { className: 'plan-item-title mono' }, `${formatLogicalClock(pk.startMin, pk.startMin >= 1440)}–${formatLogicalClock(pk.endMin, pk.endMin > 1440)}`),
              el('div', { className: 'plan-item-sub mono' }, pk.label)
            ),
            el('button', {
              type: 'button', className: 'btn-sage-soft btn-xs', disabled: readOnly,
              dataset: { planFillPocketStart: String(pk.startMin), planFillPocketEnd: String(pk.endMin), planDate: dateKey }
            }, `Fill ${Math.min(6, pk.fitsCount)}×`)
          )
        ))
      ));
    }

    const prevRibbonDate = agendaPane.dataset.planRibbonDate || '';
    const ribbonKey = mode !== 'week' ? `${dateKey}|${ctx.win.startMin}|${ctx.win.endMin}` : '';
    const prevRibbonScrollLeft = (mode !== 'week' && prevRibbonDate === dateKey)
      ? (agendaPane.querySelector<HTMLElement>('.dl-svg-scroll')?.scrollLeft || 0)
      : 0;
    agendaPane.replaceChildren(...nodes);
    agendaPane.dataset.planRibbonDate = mode !== 'week' ? dateKey : '';
    if (mode !== 'week') {
      const nextScroll = agendaPane.querySelector<HTMLElement>('.dl-svg-scroll');
      syncDaylineRibbonScroll(nextScroll, agendaPane, ribbonKey, ctx.win, ctx.nowMin, isToday, prevRibbonScrollLeft);
    } else {
      delete agendaPane.dataset.dlCenteredKey;
      delete agendaPane.dataset.dlCenteredAligned;
    }
  }

  if (pulseOnly) return;
  const footEl = byId('plan-sheet-foot');
  footEl.hidden = !isPastOrToday;
  if (isPastOrToday) {
    const hasDiary = noteRepo.hasKey(diaryNoteKey(dateKey));
    const headlineVal = proj.day.headline || '';
    const diaryCls = (hasDiary ? 'btn-sage-soft' : 'btn-ghost') + ' btn-xs';
    const diaryTitle = hasDiary ? `Open saved diary entry for ${dateKey}` : `Write a longer diary entry for ${dateKey}`;
    const diaryTxt = hasDiary ? 'Diary · ●' : 'Diary';
    const existingInp = footEl.querySelector<HTMLInputElement>('[data-plan-headline-date]');
    const existingSt = footEl.querySelector<HTMLElement>('[data-plan-headline-status]');
    const existingDiary = footEl.querySelector<HTMLButtonElement>('[data-plan-open-diary]');
    if (existingInp && existingSt && existingDiary) {
      const sameDate = existingInp.dataset.planHeadlineDate === dateKey;
      const isFocusedInp = document.activeElement === existingInp;
      existingInp.readOnly = readOnly;
      if (!sameDate && !isFocusedInp) {
        existingInp.dataset.planHeadlineDate = dateKey;
        existingInp.setAttribute('aria-label', `1-Line Day Headline for ${dateKey}`);
        existingInp.value = headlineVal;
        existingSt.textContent = '';
      } else if (sameDate && !isFocusedInp && existingInp.value !== headlineVal) {
        existingInp.value = headlineVal;
        if (!headlineVal) existingSt.textContent = '';
      }
      existingDiary.className = diaryCls;
      existingDiary.dataset.planOpenDiary = dateKey;
      existingDiary.title = diaryTitle;
      existingDiary.textContent = diaryTxt;
    } else {
      footEl.replaceChildren(
        el('input', {
          type: 'text', className: 'plan-headline-input',
          maxLength: 300, readOnly, value: headlineVal,
          'aria-label': `1-Line Day Headline for ${dateKey}`,
          dataset: { planHeadlineDate: dateKey },
          placeholder: 'Write a 1-line headline for this day…'
        }),
        el('span', { className: 'plan-headline-status mono', dataset: { planHeadlineStatus: '1' } }, ''),
        el('button', {
          type: 'button',
          className: diaryCls,
          dataset: { planOpenDiary: dateKey },
          title: diaryTitle
        }, diaryTxt)
      );
    }
  } else if (footEl.childElementCount > 0) {
    footEl.replaceChildren();
  }
}

export function resolvePlanStudioWindow(selectedKey: IsoDateKey, proj: DayProjection | null = null): PlanStudioWindowResult {
  const dayProj = proj || getDayProjection(state, selectedKey);
  const ctx = buildDaylineRenderContext(selectedKey, dayProj, state);
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const floorMin = Math.min(cut, ctx.win.startMin);
  const maxEnd = 1440 + cut;
  const win: DaylineWindow = {
    startMin: Math.max(floorMin, ctx.win.startMin - (planUi.studioPadBeforeMin || 0)),
    endMin: Math.min(maxEnd, ctx.win.endMin + (planUi.studioPadAfterMin || 0))
  };
  return { ctx, cut, floorMin, maxEnd, win };
}

export function renderPlanHoursStudio(
  selectedKey: IsoDateKey,
  proj: DayProjection,
  isToday: boolean,
  readOnly: boolean,
  opts: RenderPlanSheetOptions = {}
): boolean {
  const pulseOnly = Boolean(opts?.pulseOnly);
  const wakeNonInput = Boolean(opts?.wakeNonInput);
  const { ctx, cut, floorMin, maxEnd, win } = resolvePlanStudioWindow(selectedKey, proj);
  const studioWinBtn = byId('plan-studio-window');
  const spanText = formatDayWindowSpan(win.startMin, win.endMin);
  studioWinBtn.textContent = spanText;
  studioWinBtn.title = cut > 0
    ? `Dayline ${spanText} · New day at ${formatMinAsClock(cut)} — click to customize in Settings`
    : `Dayline ${spanText} — click to customize in Settings`;

  const earlierBtn = byId('btn-plan-studio-earlier');
  const laterBtn = byId('btn-plan-studio-later');
  earlierBtn.hidden = win.startMin <= floorMin;
  laterBtn.hidden = win.endMin >= maxEnd;
  if (!earlierBtn.hidden) {
    const nextStart = Math.max(floorMin, win.startMin - 120);
    earlierBtn.setAttribute('aria-label', `Show earlier hours from ${formatMinAsClock(nextStart)}`);
  }
  if (!laterBtn.hidden) {
    const nextEnd = Math.min(maxEnd, win.endMin + 120);
    laterBtn.setAttribute('aria-label', `Show later hours to ${formatLogicalClock(nextEnd, nextEnd > 1440)}`);
  }

  const selHost = byId('plan-studio-selection');
  const selDeferred = pulseOnly && shouldDeferDomRefresh(selHost, wakeNonInput);
  if (!selDeferred) {
    const selCard = buildPlanStudioSelectionCard(selectedKey, proj, isToday, readOnly, ctx.nowMin);
    if (!selCard && planUi.selectedBlockId) planUi.selectedBlockId = null;
    selHost.hidden = !selCard;
    if (selCard) selHost.replaceChildren(selCard);
    else selHost.replaceChildren();
  }

  byId('plan-studio-host').replaceChildren(
    renderDaylineSvg({
      stateRef: state, dateKey: selectedKey, projection: proj, density: 'studio',
      interactive: !readOnly, selectedId: planUi.selectedBlockId,
      ...ctx, win
    })
  );
  return selDeferred;
}

function parkPlanEditors(): void {
  const dock = byIdOrNull('plan-editors-dock');
  if (!dock) return;
  const agendaPane = byIdOrNull('plan-agenda-pane');
  const keepHours = planUi.dayTab === 'hours';
  const forms: ReadonlyArray<readonly [HTMLElement | null, boolean]> = [
    [byIdOrNull('plan-event-editor'), planUi.eventFormOpen],
    [byIdOrNull('plan-sketch-editor'), planUi.sketchFormOpen]
  ];
  for (const [formEl, isOpen] of forms) {
    if (!formEl || formEl.parentElement === dock) continue;
    const inAgenda = Boolean(agendaPane && agendaPane.contains?.(formEl));
    if (!isOpen || inAgenda || !keepHours) dock.append(formEl);
  }
}

function mountPlanEditorInSheet(formEl: HTMLElement | null, isOpen: boolean): void {
  const dock = byIdOrNull('plan-editors-dock');
  if (!formEl) return;
  let target: Element | null = dock;
  if (isOpen) {
    const sheet = byIdOrNull('plan-day-sheet');
    const slotKey = planUi.dayTab === 'hours' ? 'studio-editor' : 'editor';
    const slot = sheet && !sheet.hidden ? sheet.querySelector?.(`[data-plan-slot="${slotKey}"]`) : null;
    if (slot) target = slot;
  }
  if (target && formEl.parentElement !== target) target.append(formEl);
}

export function syncPlanEventMeta(): void {
  const goalVal = bySelect('plan-evt-goal').value || '';
  const repVal = bySelect('plan-evt-repeat').value || 'none';
  const hasRep = repVal === 'daily' || repVal === 'weekly' || repVal === 'monthly' || repVal === 'yearly';
  const isPt = planUi.evtDraftTimeMode === 'point';
  const stD = byInput('plan-evt-start-date').value;
  const enD = byInput('plan-evt-end-date').value;
  const summaryBits: string[] = [];
  if (goalVal) {
    const linked = findGoalById(goalVal);
    if (linked) summaryBits.push(linked.name);
  }
  if (hasRep) summaryBits.push(`↻ ${repVal}`);
  if (!isPt && stD && enD && enD > stD) summaryBits.push('Multi-day');
  byId('plan-evt-meta').textContent = summaryBits.join(' · ');
}

export function renderPlanEditors(selectedKey: IsoDateKey): void {
  const readOnly = storage.getMode() === 'readonly';
  const evtForm = byId('plan-event-editor');
  mountPlanEditorInSheet(evtForm, planUi.eventFormOpen);
  evtForm.hidden = !planUi.eventFormOpen;
  if (planUi.eventFormOpen) {
    const isEdit = Boolean(planUi.editingEventId);
    byId('plan-evt-form-title').textContent = isEdit ? 'Edit Event' : 'Add Event';
    const saveEvtBtn = byButton('btn-plan-evt-save');
    saveEvtBtn.textContent = isEdit ? 'Save Event' : 'Add Event';
    saveEvtBtn.disabled = readOnly;
    byInput('plan-evt-title').readOnly = readOnly;
    bySelect('plan-evt-kind').disabled = readOnly;
    const goalSel = bySelect('plan-evt-goal');
    const curGoalVal = planUi.evtDraftGoalId !== null ? planUi.evtDraftGoalId : (goalSel.value || '');
    const goalItems: Array<{ id: string; label: string }> = [{ id: '', label: 'None (General)' }];
    for (const g of orderedGoalsList()) {
      if (isGoalTerminal(g) && g.id !== curGoalVal) continue;
      goalItems.push({ id: g.id, label: `${g.name} (${g.kind === 'track' ? 'Track' : 'Goal'})` });
    }
    const goalSig = goalItems.map((it) => `${it.id}:${it.label}`).join('|');
    if (goalSel.childElementCount === 0 || goalSel.dataset.planEvtGoalSig !== goalSig) {
      goalSel.replaceChildren(...goalItems.map((it) => el('option', { value: it.id }, it.label)));
      goalSel.dataset.planEvtGoalSig = goalSig;
    }
    if (goalSel.value !== curGoalVal) goalSel.value = curGoalVal;
    planUi.evtDraftGoalId = null;
    goalSel.disabled = readOnly;

    const tm = isOneOf(CALENDAR_TIME_MODES, planUi.evtDraftTimeMode) ? planUi.evtDraftTimeMode : 'interval';
    const isInt = tm === 'interval';
    const isPt = tm === 'point';
    const isAll = tm === 'allDay';
    const modeBtns: ReadonlyArray<readonly [string, boolean]> = [
      ['btn-plan-evt-mode-interval', isInt],
      ['btn-plan-evt-mode-point', isPt],
      ['btn-plan-evt-mode-allday', isAll]
    ];
    for (const [btnId, active] of modeBtns) {
      const b = byButton(btnId);
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
      b.disabled = readOnly;
    }
    byId('plan-evt-start-date-lbl').textContent = (isPt || !planUi.evtMoreOpen) ? 'Date' : 'Start Date';
    byId('plan-evt-end-date-field').hidden = isPt;
    byInput('plan-evt-start-date').disabled = readOnly;
    byInput('plan-evt-end-date').disabled = readOnly;
    byId('plan-evt-time-row').hidden = isAll;
    byId('plan-evt-start-time-lbl').textContent = isPt ? 'Time' : 'Start';
    byId('plan-evt-end-time-field').hidden = isPt;
    byInput('plan-evt-start-time').readOnly = readOnly;
    byInput('plan-evt-end-time').readOnly = readOnly;

    const repSel = bySelect('plan-evt-repeat');
    const repVal = repSel.value || 'none';
    const hasRep = repVal === 'daily' || repVal === 'weekly' || repVal === 'monthly' || repVal === 'yearly';
    repSel.disabled = readOnly;
    byId('plan-evt-rec-interval-field').hidden = !hasRep;
    byInput('plan-evt-rec-interval').readOnly = readOnly;
    byId('plan-evt-rec-weekly-row').hidden = repVal !== 'weekly';
    byId('plan-evt-rec-until-row').hidden = !hasRep;
    byInput('plan-evt-rec-until').disabled = readOnly;
    byId('plan-evt-rec-days').querySelectorAll<HTMLButtonElement>('[data-plan-rec-dow]').forEach((btn) => {
      const dow = Number(btn.dataset.planRecDow);
      const on = Array.isArray(planUi.evtRecWeekdays) && planUi.evtRecWeekdays.includes(dow);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.disabled = readOnly;
    });

    const moreOpen = Boolean(planUi.evtMoreOpen);
    const moreBtn = byId('btn-plan-evt-more');
    moreBtn.setAttribute('aria-expanded', String(moreOpen));
    moreBtn.textContent = moreOpen ? 'Less options ▴' : 'More options ▾';
    byId('plan-evt-more-panel').hidden = !moreOpen;

    syncPlanEventMeta();
  }

  const skForm = byId('plan-sketch-editor');
  mountPlanEditorInSheet(skForm, planUi.sketchFormOpen);
  skForm.hidden = !planUi.sketchFormOpen;
  if (planUi.sketchFormOpen) {
    const isEdit = Boolean(planUi.editingBlockId);
    const isBead = planUi.sketchDraftKind === 'bead';
    byId('plan-sk-form-title').textContent = isEdit
      ? `Edit Block · ${formatDateNice(selectedKey, true)}`
      : `${isBead ? 'Unscheduled Block' : 'Plan Block'} · ${formatDateNice(selectedKey, true)}`;
    const saveSkBtn = byButton('btn-plan-sk-save');
    saveSkBtn.textContent = isEdit ? 'Save Changes' : (isBead ? 'Add Unscheduled' : 'Add Block');
    saveSkBtn.disabled = readOnly;
    const { startIn, durIn } = syncBlockComposerFields({
      pinnedBtnId: 'btn-plan-sk-kind-pinned',
      beadBtnId: 'btn-plan-sk-kind-bead',
      startFieldId: 'plan-sk-start-field',
      bucketFieldId: 'plan-sk-bucket-field',
      bucketSelId: 'plan-sk-bucket-select',
      startInputId: 'plan-sk-start-time',
      durInputId: 'plan-sk-duration',
      intentInputId: 'plan-sk-intent'
    }, isBead, planUi.sketchDraftBucket, readOnly);
    if (planUi.sketchDraftStartMin !== null) {
      startIn.value = formatMinAsClock(planUi.sketchDraftStartMin);
      planUi.sketchDraftStartMin = null;
    }
    const g = getActiveGoal();
    const d = getActiveDomain();
    syncDurPresetChips('plan-sk-dur-presets', 'plan-dur-preset', durIn.value, readOnly);
    byId('plan-sk-context').textContent = isEdit ? 'Adjust time, duration, or intent' : `${g.name} · ${d.name}`;
  }
}

export function renderPlanView(): void {
  if (shellUi.activeView !== 'plan') return;
  shellUi.dirtyViews.delete('plan');

  const todayKey = activeDateKey;
  const selectedKey = getPlanSelectedKey();
  const cursorKey = getPlanCursorKey();
  const mode: 'month' | 'week' = planUi.mode === 'week' ? 'week' : 'month';
  const readOnly = storage.getMode() === 'readonly';

  setActiveTab('btn-plan-month', mode === 'month');
  setActiveTab('btn-plan-week', mode === 'week');
  byId('plan-period-label').textContent = formatPlanPeriodTitle(mode, cursorKey);

  const icsFeeds = getImportedIcsFeeds(state);
  const toolsOpen = Boolean(planUi.toolsOpen);
  const toolsDrawer = byId('plan-tools-drawer');
  toolsDrawer.hidden = !toolsOpen;
  const toolsBtn = byId('btn-plan-tools');
  toolsBtn.classList.toggle('is-on', toolsOpen || Boolean(planUi.stampMode));
  toolsBtn.setAttribute('aria-expanded', String(toolsOpen));
  toolsBtn.textContent = planUi.stampMode
    ? `Stamp: ${(planUi.stampMode !== 'reset' ? DAY_MODE_META[planUi.stampMode]?.short : null) || 'Sched'} ${toolsOpen ? '▴' : '▾'}`
    : (icsFeeds.length > 0 ? `Tools · ${icsFeeds.length} ${toolsOpen ? '▴' : '▾'}` : `Tools ${toolsOpen ? '▴' : '▾'}`);
  toolsBtn.title = 'Day Mode stamp bar, Rhythm Seasons, and .ics feeds';

  if (toolsOpen) {
    byId('plan-stamp-bar').querySelectorAll<HTMLButtonElement>('[data-plan-stamp-pick]').forEach((btn) => {
      const act = planUi.stampMode === btn.dataset.planStampPick;
      btn.classList.toggle('is-active', act);
      btn.setAttribute('aria-pressed', String(act));
      btn.disabled = readOnly;
    });
    byButton('btn-plan-ics-import').disabled = readOnly;
    const feedsEl = byId('plan-ics-feeds');
    feedsEl.hidden = icsFeeds.length === 0;
    if (icsFeeds.length > 0) {
      feedsEl.replaceChildren(
        el('span', { className: 'kicker' }, 'Feeds:'),
        ...icsFeeds.map((f) => el('button', {
          type: 'button',
          className: 'plan-feed-chip',
          disabled: readOnly,
          dataset: { planRemoveFeed: f.sourceTag },
          title: `Remove all ${f.count} imported ${f.count === 1 ? 'event' : 'events'} from ${f.sourceTag}`
        }, `${f.sourceTag} (${f.count}) ×`))
      );
    }
  }

  byId('plan-month-view').hidden = mode !== 'month';
  byId('plan-week-view').hidden = mode !== 'week';
  byId('plan-day-sheet').hidden = false;

  parkPlanEditors();
  if (mode === 'month') renderPlanMonthView(cursorKey, selectedKey, todayKey);
  else renderPlanWeekView(cursorKey, selectedKey, todayKey);

  renderPlanDaySheet(selectedKey, mode);
  renderPlanEditors(selectedKey);
  renderPlanHorizonView(cursorKey, todayKey);

  markPlanPulseRendered(Date.now());
  if (storage.getMode() === 'idb' && !noteRepo.isIndexHydrated()) {
    void noteRepo.ensureIndex();
  }
  if (storage.getMode() === 'idb' && !storage.isAllDaysHydrated()) {
    const cutoff = storage.getDaysWindowCutoff();
    const firstVisibleKey = mode === 'month'
      ? getMonthGridDates(cursorKey)[0]?.dateKey
      : getWeekDates(cursorKey)[0];
    const needsOlder = !cutoff
      || selectedKey <= cutoff
      || cursorKey <= cutoff
      || Boolean(firstVisibleKey && firstVisibleKey <= cutoff);
    if (needsOlder) void storage.ensureAllDaysHydrated();
  }
}

export function isPlanShowingTodayDayline(): boolean {
  if (planUi.mode === 'week') {
    return getWeekDates(getPlanCursorKey()).includes(activeDateKey) || getPlanSelectedKey() === activeDateKey;
  }
  return getPlanSelectedKey() === activeDateKey;
}

function pulsePlanMonthAgendaRibbonOnly(
  dateKey: IsoDateKey,
  proj: DayProjection,
  readOnly: boolean,
  wakeNonInput = false
): 'none' | 'deferred' | 'patched' {
  const agendaPane = byIdOrNull('plan-agenda-pane');
  const scroller = agendaPane?.querySelector<HTMLElement>('.dl-ribbon-shell .dl-svg-scroll');
  if (!scroller || !agendaPane) return 'none';
  if (shouldDeferDomRefresh(scroller, wakeNonInput)) return 'deferred';
  const ctx = buildDaylineRenderContext(dateKey, proj, state);
  const prevLeft = scroller.scrollLeft;
  scroller.replaceChildren(renderDaylineSvg({
    stateRef: state, dateKey, projection: proj, density: 'ribbon',
    interactive: !readOnly, selectedId: planUi.selectedBlockId, ...ctx
  }));
  const noteEl = agendaPane.querySelector<HTMLElement>('[data-plan-ribbon-note]');
  if (noteEl) noteEl.textContent = formatDayWindowSpan(ctx.win.startMin, ctx.win.endMin);
  syncDaylineRibbonScroll(scroller, agendaPane, `${dateKey}|${ctx.win.startMin}|${ctx.win.endMin}`, ctx.win, ctx.nowMin, true, prevLeft);
  return 'patched';
}

registerPlanPulseHandler((force, nextKey, lastKey, wakeNonInput = false) => {
  if (!isPlanShowingTodayDayline()) return;
  const editorOpen = Boolean(planUi.eventFormOpen || planUi.sketchFormOpen);
  if (force && !editorOpen) {
    renderPlanView();
    return;
  }
  if (!force && nextKey === lastKey) return;
  const todayKey = activeDateKey;
  const selectedKey = getPlanSelectedKey();
  const cursorKey = getPlanCursorKey();
  const mode: 'month' | 'week' = planUi.mode === 'week' ? 'week' : 'month';
  const readOnly = storage.getMode() === 'readonly';
  const bypassFocus = Boolean(force || wakeNonInput);
  let deferred = false;

  if (mode === 'week') {
    const wkRes = pulsePlanWeekTodayRow(cursorKey, selectedKey, todayKey, bypassFocus);
    if (wkRes === 'deferred') deferred = true;
    else if (wkRes === 'rebuild') {
      if (!force && shouldDeferDomRefresh(byId('plan-week-ledger'), bypassFocus)) deferred = true;
      else renderPlanWeekView(cursorKey, selectedKey, todayKey);
    }
  }

  if (selectedKey === todayKey) {
    const proj = getDayProjection(state, todayKey);
    if (planUi.dayTab === 'hours') {
      if (!force && shouldDeferDomRefresh(byId('plan-studio-host'), bypassFocus)) deferred = true;
      else if (renderPlanHoursStudio(todayKey, proj, true, readOnly, { pulseOnly: true, wakeNonInput: bypassFocus })) deferred = true;
    } else if (editorOpen) {
      if (mode !== 'week' && pulsePlanMonthAgendaRibbonOnly(todayKey, proj, readOnly, bypassFocus) === 'deferred') deferred = true;
    } else if (shouldDeferDomRefresh(byId('plan-agenda-pane'), bypassFocus)) {
      if (mode !== 'week') pulsePlanMonthAgendaRibbonOnly(todayKey, proj, readOnly, bypassFocus);
      deferred = true;
    } else {
      renderPlanDaySheet(todayKey, mode, { pulseOnly: true, wakeNonInput: bypassFocus, proj });
    }
  }

  if (!deferred) markPlanPulseRendered(Date.now());
});
