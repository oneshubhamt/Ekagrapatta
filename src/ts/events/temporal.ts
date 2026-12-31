/* =========================================================================
 * 8B. TEMPORAL EVENTS (DAYLINE DRAG/RESIZE, PLAN CALENDAR & INSIGHTS)
 * ========================================================================= */
import { BLOCK_BUCKETS, DAY_MODES } from '../core/constants';
import {
  clampInt,
  formatLogicalClock,
  formatMinAsClock,
  isOneOf,
  isValidIsoDate,
  parseClockToMin,
  toLogicalDayMin
} from '../core/utils';
import {
  attrDateKey,
  attrId,
  byId,
  byInput,
  closestEl,
  closestElAs,
  closestFromEvent,
  closestFromEventAs,
  dataDateKey,
  dataId,
  delData,
  eventEl,
  getData,
  onChange as domOnChange,
  onClick as domOnClick,
  onInput as domOnInput,
  onSelectChange as domOnSelectChange,
  setData,
  setRovingFocus
} from '../core/dom';
import { sanitizeDayCutoff } from '../core/schema';
import { activeDateKey, state } from '../core/store';
import { getActiveDomain } from '../core/selectors';
import { storage } from '../storage/engine';
import {
  clearSessionDeleteArm,
  focusUi,
  getActiveDateKey,
  insightsUi,
  planUi,
  resetFocusDaylineComposer,
  resetPlanEventFormState,
  resetPlanSketchFormState,
  resetPlanTransientUi,
  setFocusUiState,
  setInsightsFilters,
  setPlanUiState,
  showToast,
  syncAppNav,
  toggleFocusDaylineSelection,
  toggleFocusDrawer,
  togglePlanBlockSelection
} from '../runtime/state';
import { isBlockLiveActive } from '../timer/engine';
import { renderDaylinePulse, renderTodayDayline, setDaylineDragActive, syncDurPresetChips } from '../views/dayline';
import { formatBaselineDaySummary, formatHeatDaySummary, formatHourBucketReadout, formatWeekdayReadout, insightsChartCache } from '../views/insights-charts';
import { getPlanSelectedKey } from '../views/plan-views';
import { renderPlanEditors, renderPlanView, syncPlanEventMeta } from '../views/plan-sheet';
import { setWorkspaceView } from '../views/shell';
import {
  clearPendingDayHeadline, ensureWritable, flushPendingDayHeadline, handleSessionDeleteClick, hasPendingDayHeadline,
  openDiaryForDate, openManualLogModal, scheduleDayHeadlineSave, selectDomain,
  selectInsightsHeatKey, setInsightsDomainScope, setInsightsHeatSpan, setInsightsRange,
  setInsightsRhythmTab, setSessionRating
} from '../actions/focus';
import { openSettingsModal } from '../actions/settings';
import { openGoalLastDomainNote, openGoalManager, resumeGoalFromPlan } from '../actions/goals';
import {
  closeDaylineComposer, loadPlannedBlockIntoFocus, movePlanDateBlock, movePlannedBlock,
  nudgePlannedBlock, openDaylineComposer, pinUnscheduledBlock, removePlannedBlock,
  removeRestBlock, resizePlanDateBlock, resizePlannedBlock, saveDaylineSketch,
  setDaylineComposerKind, setDaylineMode, setPlanSketchKind, shiftPassedSketchForward
} from '../actions/dayline';
import {
  closeCalendarEventEditor, closePlanSketchEditor, deleteCalendarEvent, expandPlanStudioWindow,
  exportPlanIcs, fillOpenPocketWithBlocks, importPlanIcsFile, inspectDaylinePointMarker,
  jumpPlanToday, openCalendarEventEditor, openPlanForDate, openPlanSketchEditor, removeIcsFeed,
  removePlanDateBlock, saveCalendarEvent, savePlanSketch, selectPlanDate, setDateDayMode,
  setPlanDayTab, setPlanEventTimeMode, setPlanHorizonMonths, setPlanMode, setPlanStampMode,
  shiftPlanPeriod, skipCalendarEventOccurrence, togglePlanEvtMore, togglePlanHorizon,
  togglePlanRhythmPicker, togglePlanTools
} from '../actions/plan';
import { handleSessionRatingOrDeleteClick, teardownCoreCommitListener, wireCoreEvents } from './core';
import type {
  AnchoredFocusBlock,
  BlockId,
  DomElement,
  DomId,
  DomInputId,
  DomSelectId,
  DomainId,
  EventId,
  GoalId,
  InsightsUi,
  IsoDateKey,
  Unsubscribe
} from '../types/index';

let domEventsAbort: AbortController | null = null;
let unsubPlanHeadlineCommit: Unsubscribe | null = null;

const listenOpts = (extra?: AddEventListenerOptions): AddEventListenerOptions | undefined =>
  domEventsAbort ? { ...extra, signal: domEventsAbort.signal } : extra;

const onClick = (id: DomId, fn: (ev: MouseEvent) => void): void => domOnClick(id, fn, domEventsAbort?.signal);
const onInput = (id: DomInputId, fn: (node: HTMLInputElement, ev: Event) => void): void => domOnInput(id, fn, domEventsAbort?.signal);
const onChange = (id: DomInputId, fn: (node: HTMLInputElement, ev: Event) => void): void => domOnChange(id, fn, domEventsAbort?.signal);
const onSelectChange = (id: DomSelectId, fn: (node: HTMLSelectElement, ev: Event) => void): void => domOnSelectChange(id, fn, domEventsAbort?.signal);

interface LinearChartOptions {
  wrapId: DomId;
  readoutId: DomId;
  selector: string;
  resolveHit: (target: Element) => { key: string; text: string } | null;
  resolveDefault: () => string;
  onPin: (key: string) => void;
}
interface DaylineDragMetrics {
  winStart: number;
  winEnd: number;
  spanMin: number;
  trackStart: number;
  trackLen: number;
  trackEnd: number;
  scale: number;
  pxPerMin: number;
}
interface DaylineDragState {
  kind: 'move' | 'resize';
  dateKey: IsoDateKey;
  blockId: BlockId;
  pointerId: number;
  startPos: number;
  moved: boolean;
  svg: SVGSVGElement;
  gEl: Element;
  bodyRect: Element;
  handleRect: Element | null;
  standTick: Element | null;
  origCoord: number;
  origSize: number;
  origStartMin: number;
  origDurMin: number;
  lastVal: number;
  readoutEl: HTMLElement | null;
  origReadout: string;
  metrics: DaylineDragMetrics | null;
  maxEndLimit: number;
  lastReadoutVal: number | null;
}
interface BindDaylineDragOptions {
  hostEl: HTMLElement | null; vertical?: boolean;
  getDateKeyFn: (svg: SVGSVGElement) => IsoDateKey;
  onMoveFn: (blockId: BlockId, nextStartMin: number, dateKey: IsoDateKey) => boolean;
  onResizeFn: (blockId: BlockId, nextDurMin: number, dateKey: IsoDateKey) => boolean;
  getReadoutEl?: ((svg: SVGSVGElement) => HTMLElement | null) | null;
}

function wireInsightsEvents(): void {
  // Workspace 3-Tab View Switcher (Plan | Focus | Insights, Focus default; arrow nav owned by global [role="tablist"])
  const switchView = (v: 'plan' | 'focus' | 'insights'): void => {
    flushPendingDayHeadline(true);
    setWorkspaceView(v);
  };
  onClick('nav-tab-plan', () => switchView('plan'));
  onClick('nav-tab-focus', () => switchView('focus'));
  onClick('nav-tab-insights', () => switchView('insights'));
  onClick('insights-live-pill', () => switchView('focus'));
  onClick('plan-live-pill', () => switchView('focus'));

  onClick('ins-range-tabs', (ev) => {
    const btn = closestFromEvent(ev, '[data-ins-range]');
    const rawRange = getData(btn, 'insRange');
    const cleanRange: InsightsUi['range'] | null = (rawRange === '7d' || rawRange === '30d' || rawRange === '90d' || rawRange === 'all') ? rawRange : null;
    if (cleanRange) setInsightsRange(cleanRange);
  });
  onClick('ins-dom-scope-active', () => setInsightsDomainScope('active'));
  onClick('ins-dom-scope-all', () => setInsightsDomainScope('all'));
  onClick('ins-domain-bars', (ev) => {
    if (closestFromEvent(ev, '[data-ins-switch-all]')) setInsightsDomainScope('all');
  });
  onClick('btn-ins-open-plan', () => {
    const key: IsoDateKey = dataDateKey(byId('btn-ins-open-plan'), 'openPlanDate') || insightsUi.selectedHeatKey || activeDateKey;
    openPlanForDate(key, 'day');
  });
  onClick('ins-reflections-body', (ev) => {
    const jumpDk = dataDateKey(closestFromEvent(ev, '[data-open-plan-date]'), 'openPlanDate');
    if (jumpDk) openPlanForDate(jumpDk, 'day');
  });
  onClick('ins-rhy-hour', () => setInsightsRhythmTab('hour'));
  onClick('ins-rhy-week', () => setInsightsRhythmTab('weekday'));
  const wireLinearChart = ({ wrapId, readoutId, selector, resolveHit, resolveDefault, onPin }: LinearChartOptions): void => {
    const wrap: HTMLElement = byId(wrapId);
    const syncBar = (ev: Event, pin = false): void => {
      const target = eventEl(ev);
      const res = target ? resolveHit(target) : null;
      if (!res) return;
      if (pin) onPin(res.key);
      byId(readoutId).textContent = res.text;
    };
    const restoreReadout = (ev?: FocusEvent | MouseEvent): void => {
      if (ev?.type === 'focusout' && ev.relatedTarget instanceof Node && wrap.contains(ev.relatedTarget)) return;
      const txt = resolveDefault();
      if (txt) byId(readoutId).textContent = txt;
    };
    wrap.addEventListener('click', (ev) => {
      const bar = closestFromEvent(ev, selector);
      if (!bar) return;
      const bars = Array.from(wrap.querySelectorAll<DomElement>(selector));
      setRovingFocus(bars, bars.indexOf(bar), false);
      syncBar(ev, true);
    }, listenOpts());
    wrap.addEventListener('mouseover', (ev) => syncBar(ev, false), listenOpts());
    wrap.addEventListener('focusin', (ev) => syncBar(ev, false), listenOpts());
    wrap.addEventListener('mouseleave', restoreReadout, listenOpts());
    wrap.addEventListener('focusout', restoreReadout, listenOpts());
    wrap.addEventListener('keydown', (ev) => {
      const item = closestFromEvent(ev, selector);
      if (!item) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        syncBar(ev, true);
        return;
      }
      const items = Array.from(wrap.querySelectorAll<DomElement>(selector));
      const idx = items.indexOf(item);
      if (idx < 0) return;
      let nextIdx: number | null = null;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') nextIdx = idx - 1;
      else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') nextIdx = idx + 1;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = items.length - 1;
      if (nextIdx !== null) {
        ev.preventDefault();
        setRovingFocus(items, nextIdx, true);
      }
    }, listenOpts());
  };

  const formatBaseReadout = (key: IsoDateKey | null | undefined): string | null => {
    const d = key ? insightsChartCache.baselineMap.get(key) : null;
    return (d && d.minutes > 0) ? formatBaselineDaySummary(d) : null;
  };
  wireLinearChart({
    wrapId: 'ins-baseline-wrap',
    readoutId: 'ins-baseline-readout',
    selector: '[data-base-key]',
    resolveHit: (target) => {
      const bar = closestEl(target, '[data-base-key]');
      const key = getData(bar, 'baseKey');
      if (!isValidIsoDate(key)) return null;
      const text = formatBaseReadout(key);
      return text ? { key, text } : null;
    },
    resolveDefault: () => (insightsUi.pinnedBaseKey && formatBaseReadout(insightsUi.pinnedBaseKey)) || insightsChartCache.defaultBaselineReadout,
    onPin: (key) => { if (isValidIsoDate(key)) setInsightsFilters({ pinnedBaseKey: key }); }
  });

  wireLinearChart({
    wrapId: 'ins-tod-wrap',
    readoutId: 'ins-tod-readout',
    selector: '[data-tod-idx], [data-wd-key]',
    resolveHit: (target) => {
      const hBar = closestEl(target, '[data-tod-idx]');
      const idxKey = getData(hBar, 'todIdx');
      if (idxKey) {
        const b = insightsChartCache.hourMap.get(idxKey);
        return b ? { key: idxKey, text: formatHourBucketReadout(b) } : null;
      }
      const wBar = closestEl(target, '[data-wd-key]');
      const wdKey = getData(wBar, 'wdKey');
      if (wdKey) {
        const w = insightsChartCache.weekdayMap.get(wdKey);
        return w ? { key: wdKey, text: formatWeekdayReadout(w) } : null;
      }
      return null;
    },
    resolveDefault: () => {
      if (insightsUi.pinnedRhythmKey) {
        const b = insightsChartCache.hourMap.get(insightsUi.pinnedRhythmKey);
        const w = insightsChartCache.weekdayMap.get(insightsUi.pinnedRhythmKey);
        if (insightsUi.rhythmTab === 'hour' && b && (b.focus + b.recovery) > 0) return formatHourBucketReadout(b);
        if (insightsUi.rhythmTab === 'weekday' && w && w.avgMinutes > 0) return formatWeekdayReadout(w);
      }
      return insightsChartCache.defaultRhythmReadout;
    },
    onPin: (key) => { setInsightsFilters({ pinnedRhythmKey: key }); }
  });

  onClick('ins-heat-30', () => setInsightsHeatSpan(30));
  onClick('ins-heat-90', () => setInsightsHeatSpan(90));
  const selectHeatCell = (cell: DomElement | null | undefined): void => {
    const heatKey = getData(cell, 'heatKey');
    if (isValidIsoDate(heatKey)) selectInsightsHeatKey(heatKey);
  };
  const restoreHeatReadout = (ev?: FocusEvent | MouseEvent): void => {
    if (ev?.type === 'focusout' && ev.relatedTarget instanceof Node && byId('ins-heatmap-wrap').contains(ev.relatedTarget)) return;
    const picked = (insightsUi.selectedHeatKey && insightsChartCache.heatmapMap.get(insightsUi.selectedHeatKey))
      || insightsChartCache.heatmapMap.get(activeDateKey);
    if (picked) byId('ins-heat-readout').textContent = formatHeatDaySummary(picked);
  };
  onClick('ins-heatmap-wrap', (ev) => {
    const cell = closestFromEvent(ev, '[data-heat-key]');
    if (cell) selectHeatCell(cell);
  });
  byId('ins-heatmap-wrap').addEventListener('keydown', (ev) => {
    const cell = closestFromEvent(ev, '[data-heat-key]');
    if (!cell) return;
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      selectHeatCell(cell);
      return;
    }
    const cells = Array.from(byId('ins-heatmap-wrap').querySelectorAll<DomElement>('[data-heat-key]'));
    const idx = cells.indexOf(cell);
    if (idx < 0) return;
    let nextIdx: number | null = null;
    if (ev.key === 'ArrowUp') nextIdx = idx - 1;
    else if (ev.key === 'ArrowDown') nextIdx = idx + 1;
    else if (ev.key === 'ArrowLeft') nextIdx = idx - 7;
    else if (ev.key === 'ArrowRight') nextIdx = idx + 7;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = cells.length - 1;
    if (nextIdx !== null) {
      ev.preventDefault();
      setRovingFocus(cells, nextIdx, true);
    }
  }, listenOpts());
  const previewHeatCell = (ev: Event): void => {
    const cell = closestFromEvent(ev, '[data-heat-key]');
    if (!cell) return;
    const lbl = cell.getAttribute('aria-label');
    if (lbl) { byId('ins-heat-readout').textContent = lbl; return; }
    const rawHeatKey = getData(cell, 'heatKey');
    const d = isValidIsoDate(rawHeatKey) ? insightsChartCache.heatmapMap.get(rawHeatKey) : null;
    if (d) byId('ins-heat-readout').textContent = formatHeatDaySummary(d);
  };
  byId('ins-heatmap-wrap').addEventListener('mouseover', previewHeatCell, listenOpts());
  byId('ins-heatmap-wrap').addEventListener('focusin', previewHeatCell, listenOpts());
  byId('ins-heatmap-wrap').addEventListener('mouseleave', restoreHeatReadout, listenOpts());
  byId('ins-heatmap-wrap').addEventListener('focusout', restoreHeatReadout, listenOpts());
  onClick('ins-stale-list', (ev) => {
    const btn = closestFromEventAs(ev, '[data-ins-focus-domain]', HTMLButtonElement);
    const domId = dataId<DomainId>(btn, 'insFocusDomain');
    if (!btn || btn.disabled || !domId) return;
    if (domId === state.workspace.activeDomainId) { setWorkspaceView('focus'); return; }
    if (!selectDomain(domId)) return;
    setWorkspaceView('focus');
    showToast(`Switched to ${getActiveDomain().name}.`);
  });

}

function bindDaylineDrag({ hostEl, vertical = false, getDateKeyFn, onMoveFn, onResizeFn, getReadoutEl = null }: BindDaylineDragOptions): void {
  if (!hostEl) return;
  let dragState: DaylineDragState | null = null;

  const readSvgNum = (elRef: Element, attr: string, fallback: number): number => {
    const raw = elRef.getAttribute(attr);
    if (raw === null || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };

  const readDragMetrics = (svg: SVGSVGElement): DaylineDragMetrics => {
    const rect = svg.getBoundingClientRect();
    const axisPx = vertical ? rect?.height : rect?.width;
    const vb = svg.viewBox?.baseVal;
    const vbAxis = vertical ? ((vb && vb.height > 0) ? vb.height : 646) : ((vb && vb.width > 0) ? vb.width : 680);
    const trackStart = readSvgNum(svg, vertical ? 'data-dl-track-y' : 'data-dl-track-x', vertical ? 14 : 18);
    const trackLen = readSvgNum(svg, vertical ? 'data-dl-track-h' : 'data-dl-track-w', vbAxis - 36);
    const winStart = readSvgNum(svg, 'data-dl-win-start', 360);
    const winEnd = readSvgNum(svg, 'data-dl-win-end', 1380);
    const spanMin = Math.max(60, winEnd - winStart);
    const scale = (axisPx > 0) ? (vbAxis / axisPx) : 1;
    const pxPerMin = (axisPx > 0) ? ((trackLen / vbAxis) * axisPx) / spanMin : 0;
    return { trackStart, trackLen, trackEnd: trackStart + trackLen, winStart, winEnd, spanMin, scale, pxPerMin };
  };

  const revertResizeVisuals = (d: DaylineDragState): void => {
    d.bodyRect.setAttribute(vertical ? 'height' : 'width', d.origSize.toFixed(1));
    if (d.handleRect) d.handleRect.setAttribute(vertical ? 'y' : 'x', (d.origCoord + d.origSize - 4).toFixed(1));
    if (!vertical && d.standTick) d.standTick.setAttribute('x', (d.origCoord + d.origSize - 6).toFixed(1));
  };

  const finishDrag = (ev: { type: string; pointerId: number }): void => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const d = dragState;
    const cancelled = ev.type !== 'pointerup';
    dragState = null;
    setDaylineDragActive(false);
    d.gEl.classList.remove('is-dragging');
    d.gEl.removeAttribute('transform');
    if (d.readoutEl && d.moved) d.readoutEl.textContent = d.origReadout;
    if (d.moved) {
      if (typeof hostEl.releasePointerCapture === 'function') {
        try { hostEl.releasePointerCapture(d.pointerId); } catch (_err) { /* ignore */ }
      }
      let committed = false;
      if (!cancelled) {
        committed = d.kind === 'resize'
          ? Boolean(onResizeFn(d.blockId, d.lastVal, d.dateKey))
          : Boolean(onMoveFn(d.blockId, d.lastVal, d.dateKey));
      }
      if (!committed && d.kind === 'resize') revertResizeVisuals(d);
      setData(hostEl, 'suppressClick', '1');
      setTimeout(() => { delData(hostEl, 'suppressClick'); }, 60);
    }
  };

  hostEl.addEventListener('pointerdown', (ev) => {
    const mode = storage.getMode();
    if (ev.button !== 0 || mode === 'readonly' || mode === 'init') return;
    if (dragState && dragState.moved) return;
    const target = eventEl(ev);
    if (!target) return;
    const resizeEl = closestEl(target, '[data-dl-resize-id]');
    const blkEl = closestEl(target, '[data-dl-block-id]');
    const svg = closestElAs(target, 'svg', SVGSVGElement);
    if (!svg || svg.classList.contains('dl-svg-inspector')) return;
    if (vertical !== svg.classList.contains('dl-svg-studio')) return;
    const id = resizeEl ? attrId<BlockId>(resizeEl, 'data-dl-resize-id') : attrId<BlockId>(blkEl, 'data-dl-block-id');
    const key = getDateKeyFn(svg);
    if (!id || !key || (key === activeDateKey && isBlockLiveActive(id))) return;
    const blk = (state.days[key]?.blocks || []).find((b): b is AnchoredFocusBlock => b.kind === 'focus' && b.id === id && b.state === 'anchored');
    if (!blk) return;
    const gEl = resizeEl ? closestEl(resizeEl, '[data-dl-block-id]') : blkEl;
    const bodyRect = gEl?.querySelector('.dl-blk-body');
    if (!gEl || !bodyRect) return;
    const handleRect = gEl?.querySelector('.dl-blk-resize') || null;
    const standTick = gEl?.querySelector('.dl-stand-tick') || null;
    const readoutEl = typeof getReadoutEl === 'function' ? getReadoutEl(svg) : null;
    const origLogicalStart = toLogicalDayMin(blk.plannedStartMin, state.config.dayCutoffMin);
    dragState = {
      kind: resizeEl ? 'resize' : 'move', dateKey: key, blockId: id, pointerId: ev.pointerId,
      startPos: vertical ? ev.clientY : ev.clientX,
      origStartMin: origLogicalStart, origDurMin: blk.plannedMin,
      origCoord: readSvgNum(bodyRect, vertical ? 'y' : 'x', 0),
      origSize: readSvgNum(bodyRect, vertical ? 'height' : 'width', vertical ? 18 : 12),
      svg, gEl, bodyRect, handleRect, standTick,
      readoutEl, origReadout: readoutEl ? (readoutEl.textContent || '') : '',
      metrics: null, maxEndLimit: 1440, lastReadoutVal: null,
      moved: false, lastVal: resizeEl ? blk.plannedMin : origLogicalStart
    };
  }, listenOpts());

  hostEl.addEventListener('pointermove', (ev) => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    if (
      !hostEl.contains(dragState.svg)
      || !hostEl.contains(dragState.gEl)
      || dragState.svg.isConnected === false
      || dragState.gEl.isConnected === false
    ) {
      finishDrag({ type: 'pointercancel', pointerId: ev.pointerId });
      return;
    }
    if (ev.pointerType === 'mouse' && ev.buttons === 0) {
      finishDrag({ type: 'pointercancel', pointerId: ev.pointerId });
      return;
    }
    const deltaPx = (vertical ? ev.clientY : ev.clientX) - dragState.startPos;
    if (!dragState.moved && Math.abs(deltaPx) < 5) return;
    if (!dragState.moved) {
      dragState.moved = true;
      setDaylineDragActive(true);
      dragState.metrics = readDragMetrics(dragState.svg);
      dragState.maxEndLimit = 1440 + sanitizeDayCutoff(state.config.dayCutoffMin);
      dragState.gEl.classList.add('is-dragging');
      if (typeof hostEl.setPointerCapture === 'function') {
        try { hostEl.setPointerCapture(ev.pointerId); } catch (_err) { /* ignore */ }
      }
    }
    const m = dragState.metrics || readDragMetrics(dragState.svg);
    const maxEndLimit = dragState.maxEndLimit;
    const deltaMin = m.pxPerMin > 0 ? deltaPx / m.pxPerMin : 0;
    const minVisual = vertical ? 18 : 12;

    if (dragState.kind === 'resize') {
      const nextDur = clampInt(Math.round((dragState.origDurMin + deltaMin) / 5) * 5, 5, 180, dragState.origDurMin);
      dragState.lastVal = nextDur;
      const max180Size = (180 / m.spanMin) * m.trackLen;
      const maxSize = Math.max(minVisual, Math.min(max180Size, m.trackEnd - dragState.origCoord));
      const nextSize = Math.max(minVisual, Math.min(maxSize, dragState.origSize + deltaPx * m.scale));
      dragState.bodyRect.setAttribute(vertical ? 'height' : 'width', nextSize.toFixed(1));
      if (dragState.handleRect) dragState.handleRect.setAttribute(vertical ? 'y' : 'x', (dragState.origCoord + nextSize - 4).toFixed(1));
      if (!vertical && dragState.standTick) dragState.standTick.setAttribute('x', (dragState.origCoord + nextSize - 6).toFixed(1));
      if (dragState.readoutEl && dragState.lastReadoutVal !== nextDur) {
        dragState.lastReadoutVal = nextDur;
        const endL = Math.min(maxEndLimit, dragState.origStartMin + nextDur);
        dragState.readoutEl.textContent = `Resizing · ${formatLogicalClock(dragState.origStartMin, dragState.origStartMin >= 1440)}–${formatLogicalClock(endL, endL > 1440)} (${nextDur}m)`;
      }
    } else {
      const maxStartMin = Math.max(m.winStart, Math.min(maxEndLimit - 5, m.winEnd - 5));
      const nextStart = clampInt(Math.round((dragState.origStartMin + deltaMin) / 5) * 5, m.winStart, maxStartMin, dragState.origStartMin);
      dragState.lastVal = nextStart;
      const minDelta = m.trackStart - dragState.origCoord;
      const maxDelta = Math.max(minDelta, m.trackEnd - (dragState.origCoord + dragState.origSize));
      const clampedDelta = Math.max(minDelta, Math.min(maxDelta, deltaPx * m.scale));
      dragState.gEl.setAttribute('transform', vertical ? `translate(0, ${clampedDelta.toFixed(1)})` : `translate(${clampedDelta.toFixed(1)}, 0)`);
      if (dragState.readoutEl && dragState.lastReadoutVal !== nextStart) {
        dragState.lastReadoutVal = nextStart;
        const endL = Math.min(maxEndLimit, nextStart + dragState.origDurMin);
        dragState.readoutEl.textContent = `Moving · ${formatLogicalClock(nextStart, nextStart >= 1440)}–${formatLogicalClock(endL, endL > 1440)} (${dragState.origDurMin}m)`;
      }
    }
  }, listenOpts());

  hostEl.addEventListener('pointerup', finishDrag, listenOpts());
  hostEl.addEventListener('pointercancel', finishDrag, listenOpts());
  hostEl.addEventListener('lostpointercapture', finishDrag, listenOpts());
}

function tryHandlePocketClick(target: Element | null, dateKey: IsoDateKey): boolean {
  if (!target) return false;
  const pocket = target.closest('[data-dl-pocket-start]');
  if (!pocket) return false;
  const pStart = Number(pocket.getAttribute('data-dl-pocket-start'));
  const pEnd = Number(pocket.getAttribute('data-dl-pocket-end'));
  if (Number.isFinite(pStart) && Number.isFinite(pEnd)) fillOpenPocketWithBlocks(dateKey, pStart, pEnd);
  return true;
}

function bindSvgKeyActivate(hostEl: HTMLElement, handler: (target: Element) => void): void {
  hostEl.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const target = eventEl(ev);
    if (!target) return;
    if (!closestEl(target, '[data-dl-point-id]') && !closestEl(target, '[data-dl-block-id]') && !closestEl(target, '[data-dl-slot-min]') && !closestEl(target, '[data-dl-pocket-start]')) return;
    ev.preventDefault();
    ev.stopPropagation();
    handler(target);
  }, listenOpts());
}

function wireDaylineEvents(): void {
  deferredDaylinePulseId = null;
  onClick('btn-dayline-stream', () => setDaylineMode('stream'));
  onClick('btn-dayline-list', () => setDaylineMode('list'));

  onClick('btn-dayline-plan', () => {
    if (focusUi.daylineComposerOpen) closeDaylineComposer();
    else openDaylineComposer();
  });
  onClick('btn-dl-kind-pinned', () => setDaylineComposerKind('anchored'));
  onClick('btn-dl-kind-bead', () => setDaylineComposerKind('bead'));
  onSelectChange('dl-bucket-select', (sel) => {
    if (isOneOf(BLOCK_BUCKETS, sel.value)) setFocusUiState({ daylineDraftBucket: sel.value });
  });
  onClick('btn-dl-composer-close', closeDaylineComposer);
  onClick('btn-dl-composer-save', saveDaylineSketch);
  (['dl-start-time', 'dl-duration-min', 'dl-intent-input'] as const).forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveDaylineSketch(); }
    }, listenOpts());
  });

  const handlePlanActions = (ev: Event): boolean => {
    const target = eventEl(ev);
    if (!target) return false;
    const loadId = dataId<BlockId>(closestEl(target, '[data-dl-load-id]'), 'dlLoadId');
    if (loadId) { loadPlannedBlockIntoFocus(loadId); return true; }
    const pinId = dataId<BlockId>(closestEl(target, '[data-dl-pin-id]'), 'dlPinId');
    if (pinId) { pinUnscheduledBlock(getActiveDateKey(), pinId); return true; }
    const delRestId = dataId<BlockId>(closestEl(target, '[data-dl-del-rest-id]'), 'dlDelRestId');
    if (delRestId) {
      removeRestBlock(getActiveDateKey(), delRestId);
      return true;
    }
    const shiftId = dataId<BlockId>(closestEl(target, '[data-dl-shift-id]'), 'dlShiftId');
    if (shiftId) { shiftPassedSketchForward(shiftId); return true; }
    const nudgeBtn = closestEl(target, '[data-dl-nudge-id]');
    const nudgeId = dataId<BlockId>(nudgeBtn, 'dlNudgeId');
    if (nudgeBtn && nudgeId) {
      nudgePlannedBlock(nudgeId, Number(getData(nudgeBtn, 'dlNudgeDelta')));
      return true;
    }
    const editId = dataId<BlockId>(closestEl(target, '[data-dl-edit-plan-id]'), 'dlEditPlanId');
    if (editId) { openDaylineComposer(null, editId); return true; }
    const delId = dataId<BlockId>(closestEl(target, '[data-dl-del-plan-id]'), 'dlDelPlanId');
    if (delId) { removePlannedBlock(delId); return true; }
    return false;
  };

  const handleSelectionBarClick = (ev: Event): void => {
    if (handlePlanActions(ev)) return;
    const target = eventEl(ev);
    if (!target) return;
    if (closestEl(target, '[data-dl-sel-close]')) {
      setFocusUiState({ daylineSelectedId: null });
      clearSessionDeleteArm();
      renderTodayDayline();
      return;
    }
    handleSessionRatingOrDeleteClick(target);
  };

  let lastBeadTapId = '';
  let lastBeadTapAt = 0;
  onClick('dayline-unscheduled-strip', (ev) => {
    const pill = closestFromEvent(ev, '[data-dl-bead-id]');
    if (!pill) return;
    const id = dataId<BlockId>(pill, 'dlBeadId');
    if (!id) return;
    const now = Date.now();
    if (lastBeadTapId === id && (now - lastBeadTapAt) < 360) {
      lastBeadTapId = '';
      lastBeadTapAt = 0;
      if (!isBlockLiveActive(id)) loadPlannedBlockIntoFocus(id);
      return;
    }
    lastBeadTapId = id;
    lastBeadTapAt = now;
    clearSessionDeleteArm();
    toggleFocusDaylineSelection(id);
    resetFocusDaylineComposer();
    renderTodayDayline();
  });
  onClick('btn-dayline-window', () => openSettingsModal('prefs', '#settings-day-start'));
  onClick('btn-dayline-open-plan', () => openPlanForDate(getActiveDateKey(), 'day'));
  onClick('btn-dayline-legend', () => {
    toggleFocusDrawer('daylineLegendOpen');
    renderTodayDayline();
  });
  onClick('dayline-passed-strip', handlePlanActions);
  onClick('dayline-selection-bar', handleSelectionBarClick);
  onClick('session-log-list', handlePlanActions);

  const ribbonHost = byId('dayline-ribbon-host');
  bindDaylineDrag({
    hostEl: ribbonHost, vertical: false,
    getDateKeyFn: (svg) => attrDateKey(svg, 'data-dl-date') || activeDateKey,
    onMoveFn: movePlannedBlock, onResizeFn: resizePlannedBlock,
    getReadoutEl: () => byId('dayline-window-note')
  });
  onClick('dl-dur-presets', (ev) => {
    const chip = closestFromEventAs(ev, '[data-dl-dur-preset]', HTMLButtonElement);
    if (!chip || chip.disabled) return;
    const dlDur = getData(chip, 'dlDurPreset');
    if (dlDur) byInput('dl-duration-min').value = dlDur;
    syncDurPresetChips('dl-dur-presets', 'dl-dur-preset', dlDur || '25', storage.getMode() === 'readonly');
  });
  onInput('dl-duration-min', (inp) => {
    syncDurPresetChips('dl-dur-presets', 'dl-dur-preset', inp.value, storage.getMode() === 'readonly');
  });
  let lastRibbonTapId = '';
  let lastRibbonTapAt = 0;

  const activateRibbonTarget = (target: Element, allowDoubleTap = false): void => {
    const ptEl = closestEl(target, '[data-dl-point-id]');
    if (ptEl) {
      const id = attrId<EventId>(ptEl, 'data-dl-point-id');
      if (id) inspectDaylinePointMarker(id, false);
      return;
    }
    const blkEl = closestEl(target, '[data-dl-block-id]');
    if (blkEl) {
      const id = attrId<BlockId>(blkEl, 'data-dl-block-id');
      if (!id) return;
      const now = Date.now();
      const isPlannedBlk = blkEl.classList.contains('dl-blk-planned');
      if (allowDoubleTap && isPlannedBlk && lastRibbonTapId === id && (now - lastRibbonTapAt) < 360) {
        lastRibbonTapId = '';
        lastRibbonTapAt = 0;
        if (!isBlockLiveActive(id)) loadPlannedBlockIntoFocus(id);
        return;
      }
      lastRibbonTapId = isPlannedBlk ? id : '';
      lastRibbonTapAt = isPlannedBlk ? now : 0;
      clearSessionDeleteArm();
      toggleFocusDaylineSelection(id);
      resetFocusDaylineComposer();
      renderTodayDayline();
      return;
    }
    if (tryHandlePocketClick(target, getActiveDateKey())) return;
    const slotEl = closestEl(target, '[data-dl-slot-min]');
    if (slotEl) {
      const startMin = Number(slotEl.getAttribute('data-dl-slot-min'));
      if (Number.isInteger(startMin)) openDaylineComposer(startMin);
    }
  };

  onClick('dayline-ribbon-host', (ev) => {
    if (getData(ribbonHost, 'suppressClick') === '1') return;
    const target = eventEl(ev);
    if (target) activateRibbonTarget(target, true);
  });
  bindSvgKeyActivate(ribbonHost, activateRibbonTarget);

  byId('today-dayline-card').addEventListener('focusout', scheduleDeferredDaylinePulse, listenOpts());
}

let deferredDaylinePulseId: ReturnType<typeof setTimeout> | null = null;
let weekScrollRafId: number | null = null;

export function clearTemporalUiTimers(): void {
  if (deferredDaylinePulseId !== null) {
    clearTimeout(deferredDaylinePulseId);
    deferredDaylinePulseId = null;
  }
  if (weekScrollRafId !== null) {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(weekScrollRafId);
    weekScrollRafId = null;
  }
}

function scheduleDeferredDaylinePulse(): void {
  if (deferredDaylinePulseId !== null) return;
  deferredDaylinePulseId = setTimeout(() => { deferredDaylinePulseId = null; renderDaylinePulse(false); }, 0);
}

let planHeadlineDirtyKey: IsoDateKey | null = null;
export function resetPlanHeadlineDirty(): void {
  planHeadlineDirtyKey = null;
}
function syncPlanHeadlineCommitted(): void {
  if (!planHeadlineDirtyKey || hasPendingDayHeadline(planHeadlineDirtyKey)) return;
  const dirtyKey = planHeadlineDirtyKey;
  planHeadlineDirtyKey = null;
  const foot = byId('plan-sheet-foot');
  const inp = foot?.querySelector<HTMLInputElement>('[data-plan-headline-date]');
  const st = foot?.querySelector?.('[data-plan-headline-status]');
  if (st && inp && getData(inp, 'planHeadlineDate') === dirtyKey) {
    st.textContent = String(inp.value || '').trim() ? 'Saved' : '';
  }
}

const openRhythmSeasonsInSettings = (): void => openSettingsModal('prefs', '#btn-toggle-settings-seasons');

function bindPlanDrag(hostEl: HTMLElement, vertical: boolean, getReadoutEl: (svg: SVGSVGElement) => HTMLElement | null): void {
  const getPlanSvgDateKey = (svg: SVGSVGElement): IsoDateKey => attrDateKey(svg, 'data-dl-date') || getPlanSelectedKey();
  bindDaylineDrag({
    hostEl, vertical, getDateKeyFn: getPlanSvgDateKey,
    onMoveFn: (id, val, dk) => movePlanDateBlock(dk, id, val),
    onResizeFn: (id, val, dk) => resizePlanDateBlock(dk, id, val),
    getReadoutEl
  });
}

function wirePlanToolsEvents(): void {
  onClick('btn-plan-month', () => setPlanMode('month'));
  onClick('btn-plan-week', () => setPlanMode('week'));
  onClick('btn-plan-horizon-toggle', () => togglePlanHorizon());
  onClick('btn-plan-tools', () => togglePlanTools());
  onClick('btn-plan-tools-season', openRhythmSeasonsInSettings);
  onClick('btn-plan-horizon-season', openRhythmSeasonsInSettings);
  for (const id of ['plan-month-view', 'plan-week-view'] as const) {
    const node = byId(id);
    node.addEventListener('animationend', (ev) => {
      if (ev.target === node) node.classList.remove('is-plan-expand', 'is-plan-collapse');
    }, listenOpts());
  }
  onClick('btn-plan-prev', () => shiftPlanPeriod(-1));
  onClick('btn-plan-today', jumpPlanToday);
  onClick('btn-plan-next', () => shiftPlanPeriod(1));
  onClick('plan-stamp-bar', (ev) => {
    const btn = closestFromEvent(ev, '[data-plan-stamp-pick]');
    const pick = getData(btn, 'planStampPick');
    if (pick === 'reset' || isOneOf(DAY_MODES, pick)) setPlanStampMode(pick);
  });
  onClick('plan-horizon-span-bar', (ev) => {
    const btn = closestFromEvent(ev, '[data-hz-months]');
    if (btn) setPlanHorizonMonths(Number(getData(btn, 'hzMonths')));
  });
  onClick('btn-plan-ics-import', () => { if (ensureWritable()) byId('input-plan-ics-file').click(); });
  onChange('input-plan-ics-file', (inp) => {
    importPlanIcsFile(inp.files?.[0]);
    inp.value = '';
  });
  onClick('btn-plan-ics-export', exportPlanIcs);
  onClick('plan-ics-feeds', (ev) => {
    const chip = closestFromEvent(ev, '[data-plan-remove-feed]');
    const feedName = chip ? getData(chip, 'planRemoveFeed') : undefined;
    if (feedName) removeIcsFeed(feedName);
  });
}

function wirePlanCanvasEvents(): void {
  const activateHorizonTarget = (target: Element): boolean => {
    const goalEl = closestEl(target, '[data-hz-open-goal]');
    if (goalEl) {
      const gid = attrId<GoalId>(goalEl, 'data-hz-open-goal');
      if (gid) openGoalManager(false, gid);
      return true;
    }
    if (closestEl(target, '[data-hz-open-seasons]')) {
      openRhythmSeasonsInSettings();
      return true;
    }
    const dtEl = closestEl(target, '[data-hz-open-date]');
    if (dtEl) {
      const dtIso = attrDateKey(dtEl, 'data-hz-open-date');
      if (dtIso) selectPlanDate(dtIso, false);
      return true;
    }
    const moEl = closestEl(target, '[data-hz-open-month]');
    if (moEl) {
      const rawIso = attrDateKey(moEl, 'data-hz-open-month');
      if (!rawIso) return true;
      const targetIso: IsoDateKey = rawIso.slice(0, 7) === activeDateKey.slice(0, 7) ? activeDateKey : rawIso;
      if (planUi.mode === 'week') {
        resetPlanTransientUi();
        setPlanUiState({ selectedDateKey: targetIso });
        setPlanMode('month');
      } else {
        selectPlanDate(targetIso, false);
      }
      return true;
    }
    return false;
  };
  onClick('plan-horizon-host', (ev) => {
    const target = eventEl(ev);
    if (target) activateHorizonTarget(target);
  });
  byId('plan-horizon-host').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const target = eventEl(ev);
    if (!target) return;
    if (!closestEl(target, '[data-hz-open-goal]') && !closestEl(target, '[data-hz-open-seasons]') && !closestEl(target, '[data-hz-open-month]') && !closestEl(target, '[data-hz-open-date]')) return;
    ev.preventDefault();
    activateHorizonTarget(target);
  }, listenOpts());

  onClick('plan-studio-window', () => openSettingsModal('prefs', '#settings-day-start'));
  onClick('btn-plan-studio-earlier', () => expandPlanStudioWindow('earlier'));
  onClick('btn-plan-studio-later', () => expandPlanStudioWindow('later'));
  onClick('plan-month-grid', (ev) => {
    const dk = dataDateKey(closestFromEvent(ev, '[data-plan-select-date]'), 'planSelectDate');
    if (!dk) return;
    if (planUi.stampMode) setDateDayMode(dk, planUi.stampMode);
    else selectPlanDate(dk, false);
  });

  const weekLedgerEl = byId('plan-week-ledger');
  let lastWeekScrollLeft = -1;
  const applyWeekScrollSync = (): void => {
    weekScrollRafId = null;
    if (getData(weekLedgerEl, 'weekScrollReset') === '1') {
      delData(weekLedgerEl, 'weekScrollReset');
      lastWeekScrollLeft = -1;
      return;
    }
    const targetLeft = lastWeekScrollLeft;
    if (targetLeft < 0) return;
    weekLedgerEl.querySelectorAll<HTMLElement>('.dl-svg-scroll').forEach((node) => {
      if (node.scrollLeft !== targetLeft) node.scrollLeft = targetLeft;
    });
  };
  weekLedgerEl.addEventListener('scroll', (ev) => {
    const scroller = eventEl(ev);
    if (!(scroller instanceof HTMLElement) || !scroller.classList.contains('dl-svg-scroll')) return;
    if (getData(weekLedgerEl, 'weekScrollReset') === '1') {
      delData(weekLedgerEl, 'weekScrollReset');
      lastWeekScrollLeft = -1;
    }
    const left = scroller.scrollLeft;
    if (left === lastWeekScrollLeft) return;
    lastWeekScrollLeft = left;
    if (typeof window.requestAnimationFrame === 'function') {
      if (weekScrollRafId === null) weekScrollRafId = window.requestAnimationFrame(applyWeekScrollSync);
    } else {
      applyWeekScrollSync();
    }
  }, listenOpts({ capture: true }));

  bindPlanDrag(weekLedgerEl, false, (svg) => closestEl(svg, '.plan-week-row')?.querySelector<HTMLElement>('[data-plan-week-sub]') || null);
  const activateWeekTarget = (target: Element): boolean => {
    const openStudioDate = dataDateKey(closestEl(target, '[data-plan-open-studio]'), 'planOpenStudio');
    if (openStudioDate) {
      if (planUi.stampMode) setDateDayMode(openStudioDate, planUi.stampMode);
      else selectPlanDate(openStudioDate, false);
      return true;
    }
    const rowDate = dataDateKey(closestEl(target, '[data-plan-week-date]'), 'planWeekDate');
    if (!rowDate) return false;
    const ptEl = closestEl(target, '[data-dl-point-id]');
    if (ptEl) {
      const id = attrId<EventId>(ptEl, 'data-dl-point-id');
      if (id) {
        const curMode = storage.getMode();
        if (curMode !== 'readonly' && curMode !== 'init') {
          const hadEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
          selectPlanDate(rowDate, false, { skipNavSync: true });
          openCalendarEventEditor(id, rowDate, { hadEditor });
        } else {
          inspectDaylinePointMarker(id, false);
        }
      }
      return true;
    }
    if (tryHandlePocketClick(target, rowDate)) return true;
    const slot = closestEl(target, '[data-dl-slot-min]');
    if (slot) {
      const startMin = Number(slot.getAttribute('data-dl-slot-min'));
      if (Number.isInteger(startMin)) selectPlanDate(rowDate, false, { sketchStartMin: startMin });
      return true;
    }
    const blk = closestEl(target, '[data-dl-block-id]');
    if (blk) {
      const id = attrId<BlockId>(blk, 'data-dl-block-id');
      if (id) selectPlanDate(rowDate, false, { selectedBlockId: id });
      return true;
    }
    return false;
  };
  onClick('plan-week-ledger', (ev) => {
    if (getData(weekLedgerEl, 'suppressClick') === '1') return;
    const target = eventEl(ev);
    if (target) activateWeekTarget(target);
  });
  bindSvgKeyActivate(weekLedgerEl, activateWeekTarget);
}

function activatePlanTimelineTarget(target: Element): boolean {
  const ptEl = closestEl(target, '[data-dl-point-id]');
  if (ptEl) {
    const id = attrId<EventId>(ptEl, 'data-dl-point-id');
    if (id) inspectDaylinePointMarker(id, true, getPlanSelectedKey());
    return true;
  }
  if (tryHandlePocketClick(target, getPlanSelectedKey())) return true;
  const slot = closestEl(target, '[data-dl-slot-min]');
  if (slot) {
    const startMin = Number(slot.getAttribute('data-dl-slot-min'));
    if (Number.isInteger(startMin)) {
      setPlanUiState({ selectedBlockId: null });
      openPlanSketchEditor(startMin, getPlanSelectedKey());
    }
    return true;
  }
  const blk = closestEl(target, '[data-dl-block-id]');
  if (blk) {
    const id = attrId<BlockId>(blk, 'data-dl-block-id');
    if (!id) return false;
    const closedEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
    resetPlanEventFormState();
    resetPlanSketchFormState();
    clearSessionDeleteArm();
    togglePlanBlockSelection(id);
    renderPlanView();
    if (closedEditor) syncAppNav('pop-if-match');
    if (planUi.selectedBlockId) {
      byId('plan-day-sheet').querySelector('.plan-stream-row.is-selected')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
    return true;
  }
  return false;
}

function savePlanSheetHeadline(inp: HTMLInputElement | null, immediate: boolean): void {
  const mode = storage.getMode();
  if (!inp || mode === 'readonly' || mode === 'init') return;
  const dk = dataDateKey(inp, 'planHeadlineDate');
  if (!dk) return;
  const nextVal = String(inp.value || '').trim().slice(0, 300);
  const prevVal = state.days[dk]?.headline || '';
  const isDirty = planHeadlineDirtyKey === dk;
  if (nextVal === prevVal && !isDirty) return;
  const st = byId('plan-sheet-foot').querySelector('[data-plan-headline-status]');
  if (nextVal === prevVal && !immediate) {
    clearPendingDayHeadline(dk);
    planHeadlineDirtyKey = null;
    if (st) st.textContent = prevVal ? 'Saved' : '';
    return;
  }
  planHeadlineDirtyKey = immediate ? null : dk;
  if (st) st.textContent = nextVal ? (immediate ? 'Saved' : 'Saving…') : '';
  const scheduled = scheduleDayHeadlineSave(dk, nextVal, {
    immediate,
    skipPlanRender: true,
    onCommitted: (ok) => {
      const curSt = byId('plan-sheet-foot').querySelector('[data-plan-headline-status]');
      if (!ok) {
        planHeadlineDirtyKey = null;
        if (curSt) curSt.textContent = (state.days[dk]?.headline || '') ? 'Saved' : '';
      } else if (!immediate && storage.getMode() !== 'idb') {
        syncPlanHeadlineCommitted();
      }
    }
  });
  if (!scheduled) {
    planHeadlineDirtyKey = null;
    if (st) st.textContent = prevVal ? 'Saved' : '';
  }
}

function syncPlanHeadlineDateAfterBlur(inp: HTMLInputElement | null): void {
  const prevDk = getData(inp, 'planHeadlineDate');
  savePlanSheetHeadline(inp, true);
  const targetKey = getPlanSelectedKey();
  if (!inp || !prevDk || prevDk === targetKey || targetKey > activeDateKey) return;
  const nextVal = state.days[targetKey]?.headline || '';
  setData(inp, 'planHeadlineDate', targetKey);
  inp.setAttribute('aria-label', `1-Line Day Headline for ${targetKey}`);
  inp.value = nextVal;
  const st = byId('plan-sheet-foot').querySelector('[data-plan-headline-status]');
  if (st) st.textContent = nextVal ? 'Saved' : '';
}

function dispatchPlanSheetAction(target: Element): void {
  const tabBtn = closestEl(target, '[data-plan-day-tab]');
  const tab = getData(tabBtn, 'planDayTab');
  if (tab === 'agenda' || tab === 'hours') { setPlanDayTab(tab); return; }
  if (closestEl(target, '[data-plan-toggle-rhythm]')) { togglePlanRhythmPicker(); return; }
  const modeBtn = closestEl(target, '[data-plan-day-mode]');
  const dayMode = getData(modeBtn, 'planDayMode');
  if (modeBtn && (dayMode === 'reset' || isOneOf(DAY_MODES, dayMode))) {
    setPlanUiState({ rhythmOpen: false });
    setDateDayMode(dataDateKey(modeBtn, 'planDate'), dayMode);
    return;
  }
  const addEvt = closestEl(target, '[data-plan-add-event]');
  if (addEvt) { openCalendarEventEditor(null, dataDateKey(addEvt, 'planAddEvent')); return; }
  const editEvtId = dataId<EventId>(closestEl(target, '[data-plan-edit-event]'), 'planEditEvent');
  if (editEvtId) { openCalendarEventEditor(editEvtId); return; }
  const skipOcc = closestEl(target, '[data-plan-skip-occ-evt]');
  const skipEvtId = dataId<EventId>(skipOcc, 'planSkipOccEvt');
  const skipOccDate = dataDateKey(skipOcc, 'planSkipOccDate');
  if (skipEvtId && skipOccDate) { skipCalendarEventOccurrence(skipEvtId, skipOccDate); return; }
  const delEvtId = dataId<EventId>(closestEl(target, '[data-plan-delete-event]'), 'planDeleteEvent');
  if (delEvtId) { deleteCalendarEvent(delEvtId); return; }
  const fillPk = closestEl(target, '[data-plan-fill-pocket-start]');
  const fillDk = dataDateKey(fillPk, 'planDate');
  if (fillPk && fillDk) {
    fillOpenPocketWithBlocks(fillDk, Number(getData(fillPk, 'planFillPocketStart')), Number(getData(fillPk, 'planFillPocketEnd')));
    return;
  }
  const addSk = closestEl(target, '[data-plan-add-sketch]');
  if (addSk) { openPlanSketchEditor(null, dataDateKey(addSk, 'planAddSketch')); return; }
  const editBlk = closestEl(target, '[data-plan-edit-block-id]');
  const editBlkId = dataId<BlockId>(editBlk, 'planEditBlockId');
  if (editBlk && editBlkId) { openPlanSketchEditor(null, dataDateKey(editBlk, 'planDate'), editBlkId); return; }
  const loadBlkId = dataId<BlockId>(closestEl(target, '[data-plan-load-focus]'), 'planLoadFocus');
  if (loadBlkId) { loadPlannedBlockIntoFocus(loadBlkId, { switchToFocus: true }); return; }
  const shiftBlkId = dataId<BlockId>(closestEl(target, '[data-plan-shift-block-id]'), 'planShiftBlockId');
  if (shiftBlkId) { shiftPassedSketchForward(shiftBlkId); return; }
  const pinBtn = closestEl(target, '[data-plan-pin-block-id]');
  const pinBlkId = dataId<BlockId>(pinBtn, 'planPinBlockId');
  if (pinBtn && pinBlkId) { pinUnscheduledBlock(dataDateKey(pinBtn, 'planDate'), pinBlkId); return; }
  const delBlk = closestEl(target, '[data-plan-del-block-id]');
  const delBlkId = dataId<BlockId>(delBlk, 'planDelBlockId');
  if (delBlk && delBlkId) { removePlanDateBlock(dataDateKey(delBlk, 'planDate'), delBlkId); return; }
  const delRest = closestEl(target, '[data-plan-del-rest-id]');
  const delRestId = dataId<BlockId>(delRest, 'planDelRestId');
  if (delRest && delRestId) { removeRestBlock(dataDateKey(delRest, 'planDate'), delRestId); return; }
  const rateBtn = closestEl(target, '[data-plan-rate-val]');
  if (rateBtn) {
    const idx = Number(getData(rateBtn, 'planRateIdx'));
    const val = Number(getData(rateBtn, 'planRateVal'));
    if (Number.isInteger(idx) && idx >= 0) setSessionRating(idx, val, dataDateKey(rateBtn, 'planRateDate'));
    return;
  }
  const delSess = closestEl(target, '[data-plan-del-sess-idx]');
  if (delSess) {
    const idx = Number(getData(delSess, 'planDelSessIdx'));
    if (Number.isInteger(idx) && idx >= 0) {
      handleSessionDeleteClick(idx, getData(delSess, 'planDelSessKey') || '', dataDateKey(delSess, 'planDelSessDate'));
    }
    return;
  }
  const logDate = closestEl(target, '[data-plan-log-date]');
  if (logDate) { openManualLogModal(dataDateKey(logDate, 'planLogDate')); return; }
  const resGoalId = dataId<GoalId>(closestEl(target, '[data-plan-resume-goal]'), 'planResumeGoal');
  if (resGoalId) { resumeGoalFromPlan(resGoalId); return; }
  const resNoteId = dataId<GoalId>(closestEl(target, '[data-plan-resume-note]'), 'planResumeNote');
  if (resNoteId) { openGoalLastDomainNote(resNoteId); return; }
  const manGoalId = dataId<GoalId>(closestEl(target, '[data-plan-manage-goal]'), 'planManageGoal');
  if (manGoalId) { openGoalManager(false, manGoalId); return; }
  const openDiary = closestEl(target, '[data-plan-open-diary]');
  if (openDiary) { openDiaryForDate(dataDateKey(openDiary, 'planOpenDiary')); return; }
  const selRow = closestEl(target, '[data-plan-select-block]');
  const selRowBlkId = dataId<BlockId>(selRow, 'planSelectBlock');
  if (selRow && !closestEl(target, 'button') && selRowBlkId) {
    clearSessionDeleteArm();
    togglePlanBlockSelection(selRowBlkId);
    renderPlanView();
  }
}

function wirePlanSheetEvents(): void {
  const daySheet = byId('plan-day-sheet');
  const agendaPane = byId('plan-agenda-pane');
  bindPlanDrag(agendaPane, false, () => agendaPane.querySelector<HTMLElement>('[data-plan-ribbon-note]'));
  const studioHost = byId('plan-studio-host');
  bindPlanDrag(studioHost, true, () => byId('plan-studio-window'));
  onClick('plan-studio-host', (ev) => {
    if (getData(studioHost, 'suppressClick') === '1') return;
    const target = eventEl(ev);
    if (target && activatePlanTimelineTarget(target)) ev.stopPropagation();
  });
  bindSvgKeyActivate(studioHost, activatePlanTimelineTarget);

  onClick('plan-day-sheet', (ev) => {
    const target = eventEl(ev);
    if (!target || closestEl(target, '.plan-form')) return;
    if (closestEl(target, '#plan-agenda-pane')) {
      if (getData(agendaPane, 'suppressClick') === '1') return;
      if (activatePlanTimelineTarget(target)) return;
    }
    dispatchPlanSheetAction(target);
  });

  daySheet.addEventListener('keydown', (ev) => {
    const target = eventEl(ev);
    if (!target || closestEl(target, '.plan-form')) return;
    if ((ev.key === 'Enter' || ev.key === ' ') && (closestEl(target, '[data-dl-point-id]') || closestEl(target, '[data-dl-slot-min]') || closestEl(target, '[data-dl-block-id]') || closestEl(target, '[data-dl-pocket-start]'))) {
      ev.preventDefault();
      ev.stopPropagation();
      activatePlanTimelineTarget(target);
      return;
    }
    const selRow = closestEl(target, '[data-plan-select-block]');
    const selRowBlkId = dataId<BlockId>(selRow, 'planSelectBlock');
    if ((ev.key === 'Enter' || ev.key === ' ') && selRow && target === selRow && selRowBlkId) {
      ev.preventDefault();
      clearSessionDeleteArm();
      togglePlanBlockSelection(selRowBlkId);
      renderPlanView(); return;
    }
    if (ev.key !== 'Enter') return;
    const inp = closestElAs(target, '[data-plan-headline-date]', HTMLInputElement);
    if (!inp) return;
    ev.preventDefault(); syncPlanHeadlineDateAfterBlur(inp); inp.blur();
  }, listenOpts());

  const sheetFoot = byId('plan-sheet-foot');
  sheetFoot.addEventListener('input', (ev) => {
    const inp = closestFromEventAs(ev, '[data-plan-headline-date]', HTMLInputElement);
    if (inp) savePlanSheetHeadline(inp, false);
  }, listenOpts());
  sheetFoot.addEventListener('focusout', (ev) => {
    const inp = closestFromEventAs(ev, '[data-plan-headline-date]', HTMLInputElement);
    if (inp) syncPlanHeadlineDateAfterBlur(inp);
  }, listenOpts());
}

function wirePlanEditorEvents(): void {
  onClick('plan-sk-dur-presets', (ev) => {
    const chip = closestFromEventAs(ev, '[data-plan-dur-preset]', HTMLButtonElement);
    const planDur = chip && !chip.disabled ? getData(chip, 'planDurPreset') : undefined;
    if (!planDur) return;
    byInput('plan-sk-duration').value = planDur;
    syncDurPresetChips('plan-sk-dur-presets', 'plan-dur-preset', planDur, storage.getMode() === 'readonly');
  });
  onInput('plan-sk-duration', (inp) => {
    syncDurPresetChips('plan-sk-dur-presets', 'plan-dur-preset', inp.value, storage.getMode() === 'readonly');
  });

  onClick('btn-plan-evt-mode-interval', () => setPlanEventTimeMode('interval'));
  onClick('btn-plan-evt-mode-point', () => setPlanEventTimeMode('point'));
  onClick('btn-plan-evt-mode-allday', () => setPlanEventTimeMode('allDay'));
  onClick('btn-plan-evt-more', () => togglePlanEvtMore());
  byId('plan-evt-repeat').addEventListener('change', () => { renderPlanEditors(getPlanSelectedKey()); }, listenOpts());
  byId('plan-evt-goal').addEventListener('change', () => { setPlanUiState({ evtDraftGoalId: null }); syncPlanEventMeta(); }, listenOpts());
  byId('plan-evt-end-date').addEventListener('change', syncPlanEventMeta, listenOpts());
  onClick('plan-evt-rec-days', (ev) => {
    const btn = closestFromEventAs(ev, '[data-plan-rec-dow]', HTMLButtonElement);
    if (!btn || btn.disabled) return;
    const dow = Number(getData(btn, 'planRecDow'));
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) return;
    const set = new Set(planUi.evtRecWeekdays || []);
    if (set.has(dow) && set.size > 1) set.delete(dow);
    else set.add(dow);
    setPlanUiState({ evtRecWeekdays: Array.from(set).sort((a, b) => a - b) });
    renderPlanEditors(getPlanSelectedKey());
  });
  byId('plan-evt-start-date').addEventListener('change', () => {
    const st = byInput('plan-evt-start-date').value;
    const en = byInput('plan-evt-end-date');
    if (st && (planUi.evtDraftTimeMode === 'point' || !en.value || en.value < st)) en.value = st;
    syncPlanEventMeta();
  }, listenOpts());
  byId('plan-evt-start-time').addEventListener('change', () => {
    if (planUi.evtDraftTimeMode !== 'interval' || byInput('plan-evt-start-date').value !== byInput('plan-evt-end-date').value) return;
    const sm = parseClockToMin(byInput('plan-evt-start-time').value);
    const em = parseClockToMin(byInput('plan-evt-end-time').value);
    if (sm !== null && (em === null || em <= sm)) byInput('plan-evt-end-time').value = formatMinAsClock(Math.min(1439, sm + 30));
  }, listenOpts());
  onClick('btn-plan-evt-cancel', closeCalendarEventEditor);
  onClick('btn-plan-evt-save', saveCalendarEvent);
  (['plan-evt-title', 'plan-evt-start-time', 'plan-evt-end-time'] as const).forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        saveCalendarEvent();
      }
    }, listenOpts());
  });
  onClick('btn-plan-sk-kind-pinned', () => setPlanSketchKind('anchored'));
  onClick('btn-plan-sk-kind-bead', () => setPlanSketchKind('bead'));
  onSelectChange('plan-sk-bucket-select', (sel) => {
    if (isOneOf(BLOCK_BUCKETS, sel.value)) setPlanUiState({ sketchDraftBucket: sel.value });
  });
  onClick('btn-plan-sk-cancel', closePlanSketchEditor);
  onClick('btn-plan-sk-save', savePlanSketch);
  (['plan-sk-start-time', 'plan-sk-duration', 'plan-sk-intent'] as const).forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        savePlanSketch();
      }
    }, listenOpts());
  });
}

function wirePlanEvents(): void {
  planHeadlineDirtyKey = null;
  unsubPlanHeadlineCommit = storage.onStateCommit('plan-headline', syncPlanHeadlineCommitted);
  wirePlanToolsEvents();
  wirePlanCanvasEvents();
  wirePlanSheetEvents();
  wirePlanEditorEvents();
  byId('main-view-plan').addEventListener('focusout', scheduleDeferredDaylinePulse, listenOpts());
}

let wiredFocusRoot: HTMLElement | null = null;

export function teardownDomEvents(): void {
  if (domEventsAbort) {
    domEventsAbort.abort();
    domEventsAbort = null;
  }
  if (unsubPlanHeadlineCommit) {
    unsubPlanHeadlineCommit();
    unsubPlanHeadlineCommit = null;
  }
  teardownCoreCommitListener();
  wiredFocusRoot = null;
}

export function wireEvents(): void {
  const root = byId('main-view-focus');
  if (wiredFocusRoot === root && domEventsAbort && !domEventsAbort.signal.aborted) return;
  teardownDomEvents();
  domEventsAbort = new AbortController();
  wiredFocusRoot = root;
  wireInsightsEvents();
  wirePlanEvents();
  wireCoreEvents(domEventsAbort.signal);
  wireDaylineEvents();
}
