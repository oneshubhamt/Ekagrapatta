/* =========================================================================
 * 5C-1. INSIGHTS SVG CHART PRIMITIVES & VISUAL FORMATTERS
 * ========================================================================= */
import {
  DAY_MODE_META,
  ENERGY_TIDE_WINDOW_DAYS,
  getVoiceCopy
} from './01-constants';
import {
  formatDateNice,
  formatDurationCompact,
  formatFloorRatio,
  formatFloorTargetLabel
} from './02a-utils-pure';
import {
  byId,
  el,
  setRovingFocus,
  svgEl
} from './02b-dom';
import {
  getFrictionRules,
  getHighFrictionMin,
  getRailModules,
  sanitizeDayCutoff,
  sanitizeFloorUnit
} from './03-schema';
import { state } from './03a-store';
import { insightsUi } from './06-runtime';
import { getEnergyTideClass } from './08a-dayline';
import type {
  BaselineDayItem,
  CorrelationStatBucket,
  HeatmapDayItem,
  HourBucketItem,
  InsightsResult,
  IsoDateKey,
  RatingBucketSummary,
  RecentHeadlineItem,
  WeekdayProfileItem
} from './types/index';

export interface InsightsChartCache {
  heatmapMap: Map<IsoDateKey, HeatmapDayItem>;
  baselineMap: Map<IsoDateKey, BaselineDayItem>;
  hourMap: Map<string, HourBucketItem>;
  weekdayMap: Map<string, WeekdayProfileItem>;
  recentHeadlines: RecentHeadlineItem[];
  defaultBaselineReadout: string;
  defaultRhythmReadout: string;
}

interface CorrBoxSpec {
  k: string;
  v: string;
  u?: string;
  s: string;
}

function appendYGrid(
  svg: SVGSVGElement,
  ticks: readonly number[],
  yOf: (val: number) => number,
  padL: number,
  xEnd: number,
  fmt: (val: number) => string
): void {
  const seen = new Set<number>();
  for (const val of ticks) {
    if (seen.has(val)) continue;
    seen.add(val);
    const y = yOf(val);
    svg.append(svgEl('line', {
      x1: padL, y1: y.toFixed(1), x2: xEnd, y2: y.toFixed(1),
      class: val === 0 ? 'svg-axis' : 'svg-grid'
    }));
    svg.append(svgEl('text', { x: 0, y: (y + 3).toFixed(1), class: 'svg-lbl' }, fmt(val)));
  }
}

function appendXLabel(svg: SVGSVGElement, cx: number, height: number, text: string): void {
  svg.append(svgEl('text', {
    x: cx.toFixed(1), y: height - 6, 'text-anchor': 'middle', class: 'svg-lbl'
  }, text));
}

export function formatHeatDaySummary(
  d: Pick<HeatmapDayItem, 'key' | 'isRestDay' | 'blocks' | 'floor' | 'minutes' | 'floorMet' | 'napFree' | 'recoveryWins' | 'avgRating'> & Partial<Pick<HeatmapDayItem, 'done' | 'floorUnit'>>
): string {
  const showSleep = getRailModules(state).sleep;
  const napText = !showSleep ? '' : ` · ${d.napFree === null ? 'No log' : (d.napFree ? 'Nap-Free' : getVoiceCopy(state.config.voice).insCorrNapTaken)}`;
  const recText = d.recoveryWins > 0 ? getVoiceCopy(state.config.voice).insHeatRec(d.recoveryWins) : '';
  const rateText = d.avgRating !== null ? ` · Focus ${d.avgRating}/5` : '';
  if (d.isRestDay) {
    const bonusBit = d.minutes > 0 ? ` (${formatDurationCompact(d.minutes)})` : '';
    return `${formatDateNice(d.key, true)} · Rest Day${bonusBit}${napText}${recText}${rateText}`;
  }
  const u = d.floorUnit === 'minutes' ? 'minutes' : 'blocks';
  const doneVal = (typeof d.done === 'number' && Number.isFinite(d.done)) ? d.done : (u === 'minutes' ? d.minutes : d.blocks);
  const floorText = d.floorMet ? 'Floor met' : (doneVal > 0 ? 'In progress' : (d.minutes > 0 ? 'Partial focus' : 'No blocks'));
  const progressBit = u === 'minutes'
    ? `${formatFloorRatio(doneVal, d.floor, 'minutes')} floor`
    : `${d.blocks}/${d.floor} blocks (${formatDurationCompact(d.minutes)})`;
  return `${formatDateNice(d.key, true)} · ${progressBit} · ${floorText}${napText}${recText}${rateText}`;
}

export function formatBaselineDaySummary(
  d: Pick<BaselineDayItem, 'key' | 'isRestDay' | 'blocks' | 'floor' | 'minutes' | 'floorMet'> & Partial<Pick<BaselineDayItem, 'done' | 'floorUnit'>>
): string {
  if (d.isRestDay) return `${formatDateNice(d.key, true)} · Rest Day${d.minutes > 0 ? ` (${formatDurationCompact(d.minutes)})` : ''}`;
  const u = d.floorUnit === 'minutes' ? 'minutes' : 'blocks';
  const doneVal = (typeof d.done === 'number' && Number.isFinite(d.done)) ? d.done : (u === 'minutes' ? d.minutes : d.blocks);
  const st = d.floorMet ? 'Floor met' : (doneVal > 0 ? getVoiceCopy(state.config.voice).insBaselineBelow : (d.minutes > 0 ? 'Partial focus' : 'No blocks'));
  const targetBit = u === 'minutes' ? `${formatFloorRatio(doneVal, d.floor, 'minutes')} floor` : `${d.blocks}/${d.floor} blocks`;
  return `${formatDateNice(d.key, true)} · ${formatDurationCompact(d.minutes)} · ${targetBit} (${st})`;
}

export const formatHourBucketReadout = (b: HourBucketItem): string =>
  `${b.span} · ${b.focus} focus, ${b.recovery} ${getVoiceCopy(state.config.voice).insRhyReadoutRec} (${formatDurationCompact(b.minutes)})${b.avgRating !== null ? ` · avg ${b.avgRating}/5` : ''}`;

export const formatWeekdayReadout = (w: WeekdayProfileItem): string =>
  `${w.name} · avg ${formatDurationCompact(w.avgMinutes)}/d${w.configuredUnit === 'minutes' ? '' : ` (${w.avgBlocks} blk/d)`} · floor ${formatFloorTargetLabel(w.configuredFloor, w.configuredUnit)} · ${w.days}d logged`;

export const insightsChartCache: InsightsChartCache = {
  heatmapMap: new Map(),
  baselineMap: new Map(),
  hourMap: new Map(),
  weekdayMap: new Map(),
  recentHeadlines: [],
  defaultBaselineReadout: '',
  defaultRhythmReadout: ''
};

export function renderHeatmapSvg(data: InsightsResult): void {
  const wrap = byId('ins-heatmap-wrap');
  const readout = byId('ins-heat-readout');
  const days = data.heatmapDays;
  const firstDay = days[0];
  const lastDay = days[days.length - 1];
  if (!firstDay || !lastDay) return;
  const prevScroll = wrap.scrollLeft;
  const sameSpan = wrap.childElementCount > 0
    && wrap.dataset.heatSpan === String(data.heatSpan)
    && wrap.dataset.heatAligned === '1';
  insightsChartCache.heatmapMap = new Map(days.map((d) => [d.key, d]));
  insightsChartCache.recentHeadlines = data.recentHeadlines;
  if (insightsUi.selectedHeatKey && !insightsChartCache.heatmapMap.has(insightsUi.selectedHeatKey)) {
    insightsUi.selectedHeatKey = null;
  }

  const cell = 14;
  const gap = 3;
  const step = cell + gap;
  const padL = 32;
  const padT = 18;

  const firstDow = firstDay.dow;
  const totalSlots = firstDow + days.length;
  const cols = Math.ceil(totalSlots / 7);
  const width = padL + cols * step + 18;
  const height = padT + 7 * step + 4;

  const svg = svgEl('svg', {
    class: 'ins-heatmap-svg',
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `${data.heatSpan}-day consistency heatmap, ${data.heatFloorsMet} of ${data.heatSpan} daily floors met`
  });

  const rowLabels: ReadonlyArray<readonly [number, string]> = [[0, 'Mon'], [2, 'Wed'], [4, 'Fri']];
  for (const [rowIdx, lbl] of rowLabels) {
    svg.append(svgEl('text', {
      x: 0,
      y: padT + rowIdx * step + 11,
      class: 'svg-lbl-heat'
    }, lbl));
  }

  const focusHeatKey = (insightsUi.selectedHeatKey && insightsChartCache.heatmapMap.has(insightsUi.selectedHeatKey))
    ? insightsUi.selectedHeatKey
    : lastDay.key;

  // Month labels: only mark a month as labeled once rendered (prevents dropping adjacent months like Oct)
  let lastLabeledMonth = '';
  let lastLabelCol = -3;
  days.forEach((d, idx) => {
    const slot = firstDow + idx;
    const col = Math.floor(slot / 7);
    const row = slot % 7;
    const minColGap = d.monthShort.length > 3 ? 3 : 2;
    if (d.monthShort !== lastLabeledMonth && (col - lastLabelCol) >= minColGap) {
      svg.append(svgEl('text', { x: padL + col * step, y: 12, class: 'svg-lbl-heat' }, d.monthShort));
      lastLabeledMonth = d.monthShort;
      lastLabelCol = col;
    }

    const isSelected = insightsUi.selectedHeatKey === d.key;
    const summary = formatHeatDaySummary(d);
    const cls = `heat-cell heat-l${d.level}${d.isToday ? ' heat-today' : ''}${isSelected ? ' heat-selected' : ''}`;
    const rect = svgEl('rect', {
      x: padL + col * step,
      y: padT + row * step,
      width: cell,
      height: cell,
      rx: 2.5,
      ry: 2.5,
      role: 'button',
      tabindex: d.key === focusHeatKey ? '0' : '-1',
      'aria-label': summary,
      'aria-pressed': String(isSelected),
      class: cls,
      'data-heat-key': d.key
    }, svgEl('title', null, summary));
    svg.append(rect);
  });

  wrap.replaceChildren(svg);
  wrap.dataset.heatSpan = String(data.heatSpan);
  wrap.dataset.heatAligned = wrap.scrollWidth > 0 ? '1' : '0';
  wrap.scrollLeft = sameSpan ? prevScroll : wrap.scrollWidth;
  const picked = (insightsUi.selectedHeatKey && insightsChartCache.heatmapMap.get(insightsUi.selectedHeatKey)) || lastDay;
  readout.textContent = formatHeatDaySummary(picked);
  byId('btn-ins-open-plan').dataset.openPlanDate = picked.key;
}

export function renderKpiVisuals(data: InsightsResult): void {
  // 1. Focused Time: 7-day mini bar sparkline
  const sparkDays = data.last14Days.slice(-7);
  const maxSpark = Math.max(1, ...sparkDays.map((d) => d.minutes));
  const sparkSvg = svgEl('svg', { class: 'kpi-spark', viewBox: '0 0 54 18', 'aria-hidden': 'true' });
  sparkDays.forEach((d, i) => {
    const h = d.minutes > 0 ? Math.max(3, Math.round((d.minutes / maxSpark) * 16)) : 2;
    sparkSvg.append(svgEl('rect', {
      x: i * 8, y: 18 - h, width: 5, height: h, rx: 1.5,
      class: d.floorMet ? 'svg-bar-focus' : (d.minutes > 0 ? 'svg-bar-partial' : 'heat-l0')
    }));
  });
  byId('ins-kpi-spark').replaceChildren(sparkSvg);

  // 2. Completed Blocks: avg block depth badge + source mix subtext
  const depthEl = byId('ins-stat-depth');
  depthEl.hidden = data.totalBlocks === 0;
  if (data.totalBlocks > 0) depthEl.textContent = `${data.avgBlockMin}m avg`;

  // 3. Daily Floor Hit Rate: crisp 24x24 mini ring
  const pct = data.floorHitPct ?? 0;
  const r = 9;
  const circ = 2 * Math.PI * r;
  const dash = ((pct / 100) * circ).toFixed(2);
  const ringSvg = svgEl('svg', { class: 'kpi-ring', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svgEl('circle', { cx: 12, cy: 12, r, class: 'kpi-ring-bg' }),
    pct > 0 && svgEl('circle', {
      cx: 12, cy: 12, r, class: 'kpi-ring-arc',
      transform: 'rotate(-90 12 12)',
      'stroke-dasharray': `${dash} ${circ.toFixed(2)}`
    })
  );
  byId('ins-kpi-ring').replaceChildren(ringSvg);

  // 4. Floor Streak: 7-day cadence dots
  byId('ins-kpi-dots').replaceChildren(...sparkDays.map((d) =>
    el('span', {
      className: 'kpi-dot' + (d.floorMet ? ' is-met' : ((d.blocks > 0 || d.minutes > 0) ? ' is-partial' : '')),
      title: d.isRestDay
        ? `${formatDateNice(d.key, true)}: Rest Day`
        : `${formatDateNice(d.key, true)}: ${formatFloorRatio(d.done, d.floor, d.floorUnit)} `
          + `${d.floorUnit === 'minutes' ? 'floor' : 'blocks'}`
          + `${d.blocks === 0 && d.minutes > 0 && d.floorUnit !== 'minutes' ? ` (${formatDurationCompact(d.minutes)} partial)` : ''}`
    })
  ));
}

export function renderTimeOfDaySvg(data: InsightsResult): void {
  const wrap = byId('ins-tod-wrap');
  const peakPill = byId('ins-peak-pill');
  const callout = byId('ins-tod-callout');
  const readout = byId('ins-tod-readout');
  const startBucket = Math.floor(sanitizeDayCutoff(state.config.dayCutoffMin) / 120) % 12;
  const buckets = startBucket > 0
    ? [...data.hourBuckets.slice(startBucket), ...data.hourBuckets.slice(0, startBucket)]
    : data.hourBuckets;
  insightsChartCache.hourMap = new Map(buckets.map((b) => [String(b.idx), b]));
  const maxTotal = buckets.reduce((m, b) => Math.max(m, b.focus + b.recovery), 0);

  if (maxTotal === 0) {
    insightsUi.pinnedRhythmKey = null;
    peakPill.textContent = 'No data';
    callout.hidden = true;
    readout.hidden = true;
    wrap.replaceChildren(el('div', { className: 'ins-empty ins-empty-fill' }, 'Complete a focus block to see your natural energy rhythm across the day.'));
    return;
  }

  const width = 460;
  const height = 172;
  const padL = 26;
  const padR = 8;
  const padT = 14;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const slotW = plotW / buckets.length;
  const barW = Math.max(10, Math.floor(slotW * 0.62));
  const yMax = Math.max(2, maxTotal);

  const svg = svgEl('svg', {
    class: 'ins-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': getVoiceCopy(state.config.voice).insRhyAria
  },
    svgEl('defs', null,
      svgEl('pattern', { id: 'pat-recovery', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        svgEl('rect', { width: 6, height: 6, class: 'svg-pat-bg' }),
        svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 6, class: 'svg-pat-stripe' })
      )
    )
  );

  appendYGrid(svg, [0, Math.ceil(yMax / 2), yMax], (val) => padT + plotH - (val / yMax) * plotH, padL, width - padR, String);

  let peakFocus: HourBucketItem | null = null;
  let peakRecovery: HourBucketItem | null = null;

  for (let i = 0; i < buckets.length; i += 1) {
    const b = buckets[i];
    if (!b) continue;
    if (b.focus > 0 && (!peakFocus || b.focus > peakFocus.focus)) peakFocus = b;
    if (b.recovery > 0 && (!peakRecovery || b.recovery > peakRecovery.recovery)) peakRecovery = b;

    const x = padL + i * slotW + (slotW - barW) / 2;
    const drawnFocusH = b.focus > 0 ? Math.max(3, (b.focus / yMax) * plotH) : 0;
    const drawnRecH = b.recovery > 0 ? Math.max(3, (b.recovery / yMax) * plotH) : 0;

    if (b.focus > 0) {
      const yF = Math.max(padT, padT + plotH - drawnFocusH);
      const focusLbl = `${b.span}: ${b.focus} steady focus ${b.focus === 1 ? 'session' : 'sessions'}${b.avgRating !== null ? ` · avg focus ${b.avgRating}/5` : ''}`;
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: yF.toFixed(1), width: barW, height: Math.min(plotH, drawnFocusH).toFixed(1),
        rx: 2.5, role: 'button', tabindex: '-1', 'aria-label': focusLbl,
        class: 'svg-bar-focus svg-hit', 'data-tod-idx': String(b.idx)
      }, svgEl('title', null, focusLbl)));
    }
    if (b.recovery > 0) {
      const topOfFocus = padT + plotH - drawnFocusH;
      const yR = Math.max(padT, topOfFocus - drawnRecH);
      const hR = Math.max(2, topOfFocus - yR);
      const recLbl = getVoiceCopy(state.config.voice).insRhyBarTip(b.span, b.recovery);
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: yR.toFixed(1), width: barW, height: hR.toFixed(1),
        rx: 2.5, role: 'button', tabindex: '-1', 'aria-label': recLbl,
        class: 'svg-bar-recovery svg-hit', 'data-tod-idx': String(b.idx)
      }, svgEl('title', null, recLbl)));
    }
    const tideHours = data.energyTide?.hours;
    if (Array.isArray(tideHours)) {
      const h0 = tideHours[b.idx * 2];
      const h1 = tideHours[b.idx * 2 + 1];
      const maxInt = Math.max(h0?.intensity || 0, h1?.intensity || 0);
      const tideCls = getEnergyTideClass(maxInt);
      if (tideCls) {
        const tideMins = (h0?.minutes || 0) + (h1?.minutes || 0);
        svg.append(svgEl('rect', {
          x: x.toFixed(1), y: (padT + plotH + 4).toFixed(1), width: barW, height: 4, rx: 2,
          class: `dl-tide-bar ${tideCls}`
        }, svgEl('title', null, `${ENERGY_TIDE_WINDOW_DAYS}-day tide ${b.span}: ${formatDurationCompact(tideMins)}`)));
      }
    }
    if (i % 2 === 0) appendXLabel(svg, x + barW / 2, height, b.label);
  }

  wrap.replaceChildren(svg);
  peakPill.textContent = peakFocus ? `Peak ${peakFocus.span}` : getVoiceCopy(state.config.voice).insRhyPeakRecOnly;
  readout.hidden = false;
  const defBucket = peakFocus || peakRecovery;
  if (defBucket) {
    insightsChartCache.defaultRhythmReadout = formatHourBucketReadout(defBucket);
    const rawPinnedH = insightsUi.pinnedRhythmKey ? insightsChartCache.hourMap.get(insightsUi.pinnedRhythmKey) : null;
    const pinnedH = (rawPinnedH && (rawPinnedH.focus + rawPinnedH.recovery) > 0) ? rawPinnedH : null;
    if (insightsUi.pinnedRhythmKey && !pinnedH) insightsUi.pinnedRhythmKey = null;
    readout.textContent = pinnedH ? formatHourBucketReadout(pinnedH) : insightsChartCache.defaultRhythmReadout;
    const todBars = Array.from(svg.querySelectorAll<HTMLElement>('[data-tod-idx]'));
    const activeTodKey = pinnedH ? String(pinnedH.idx) : String(defBucket.idx);
    const todIdx = todBars.findIndex((n) => n.dataset.todIdx === activeTodKey);
    setRovingFocus(todBars, todIdx >= 0 ? todIdx : todBars.length - 1, false);
  }

  const notes: string[] = [];
  if (peakFocus) notes.push(`Strongest focus window: ${peakFocus.span} (${peakFocus.focus} ${peakFocus.focus === 1 ? 'session' : 'sessions'}).`);
  if (data.energyTide?.peakHour !== null && data.energyTide?.peakHour !== undefined) {
    const pkHr = String(data.energyTide.peakHour).padStart(2, '0');
    notes.push(`${ENERGY_TIDE_WINDOW_DAYS}-day Energy Tide peaks around ${pkHr}:00.`);
  }
  if (peakRecovery) notes.push(getVoiceCopy(state.config.voice).insRhyCalloutRec(peakRecovery.span, peakRecovery.recovery));
  callout.hidden = notes.length === 0;
  callout.className = 'ins-callout' + (peakRecovery ? '' : ' is-sage');
  callout.textContent = notes.join(' ');
}

export function renderWeekdayRhythmSvg(data: InsightsResult): void {
  const wrap = byId('ins-tod-wrap');
  const peakPill = byId('ins-peak-pill');
  const callout = byId('ins-tod-callout');
  const readout = byId('ins-tod-readout');
  const prof = data.weekdayProfile;
  insightsChartCache.weekdayMap = new Map(prof.map((w) => [w.key, w]));
  const activeWds = prof.filter((w) => w.days > 0);
  const maxMin = prof.reduce((m, w) => Math.max(m, w.avgMinutes), 0);

  if (maxMin === 0) {
    insightsUi.pinnedRhythmKey = null;
    peakPill.textContent = 'No data';
    callout.hidden = true;
    readout.hidden = true;
    wrap.replaceChildren(el('div', { className: 'ins-empty ins-empty-fill' }, 'Log blocks across a few weekdays to compare Mon–Sun energy and tune your Weekly Rhythm in Settings.'));
    return;
  }

  const width = 460;
  const height = 166;
  const padL = 36;
  const padR = 10;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const yMax = Math.max(60, Math.ceil(maxMin / 30) * 30);
  const slotW = plotW / prof.length;
  const barW = Math.min(34, Math.floor(slotW * 0.56));
  const yOf = (m: number): number => padT + plotH - (m / yMax) * plotH;
  const overallAvg = activeWds.length > 0 ? activeWds.reduce((a, w) => a + w.avgMinutes, 0) / activeWds.length : 0;

  const svg = svgEl('svg', {
    class: 'ins-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': 'Mon through Sun average daily focused minutes'
  });

  appendYGrid(svg, [0, Math.round(yMax / 2), yMax], yOf, padL, width - padR, formatDurationCompact);

  let bestWd: WeekdayProfileItem | null = null;
  let dipWd: WeekdayProfileItem | null = null;
  for (let i = 0; i < prof.length; i += 1) {
    const w = prof[i];
    if (!w) continue;
    if (w.days > 0) {
      if (!bestWd || w.avgMinutes > bestWd.avgMinutes) bestWd = w;
      if (!dipWd || w.avgMinutes < dipWd.avgMinutes) dipWd = w;
    }
    const x = padL + i * slotW + (slotW - barW) / 2;
    if (w.avgMinutes > 0) {
      const h = Math.max(3, (w.avgMinutes / yMax) * plotH);
      const y = Math.max(padT, padT + plotH - h);
      const cls = (w.avgMinutes >= overallAvg ? 'svg-bar-focus' : 'svg-bar-partial') + ' svg-hit';
      const wdLbl = `${w.name}: avg ${formatDurationCompact(w.avgMinutes)}/d${w.configuredUnit === 'minutes' ? '' : ` · ${w.avgBlocks} blk/d`} (floor ${formatFloorTargetLabel(w.configuredFloor, w.configuredUnit)})`;
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: y.toFixed(1), width: barW, height: Math.min(plotH, h).toFixed(1),
        rx: 3, role: 'button', tabindex: '-1', 'aria-label': wdLbl,
        class: cls, 'data-wd-key': w.key
      }, svgEl('title', null, wdLbl)));
    }
    if (w.isCustomFloor) {
      svg.append(svgEl('circle', { cx: (x + barW / 2).toFixed(1), cy: (padT + 4).toFixed(1), r: 3.2, class: 'svg-tpl-dot' },
        svgEl('title', null, `${w.name} schedule: ${DAY_MODE_META[w.scheduledMode || 'standard'].label} (${formatFloorTargetLabel(w.configuredFloor, w.configuredUnit)})`)));
    }
    appendXLabel(svg, x + barW / 2, height, w.name);
  }

  wrap.replaceChildren(svg);
  peakPill.textContent = bestWd ? `Best ${bestWd.name}` : 'No data';
  readout.hidden = !bestWd;
  if (bestWd) {
    insightsChartCache.defaultRhythmReadout = formatWeekdayReadout(bestWd);
    const rawPinnedW = insightsUi.pinnedRhythmKey ? insightsChartCache.weekdayMap.get(insightsUi.pinnedRhythmKey) : null;
    const pinnedW = (rawPinnedW && rawPinnedW.avgMinutes > 0) ? rawPinnedW : null;
    if (insightsUi.pinnedRhythmKey && !pinnedW) insightsUi.pinnedRhythmKey = null;
    readout.textContent = pinnedW ? formatWeekdayReadout(pinnedW) : insightsChartCache.defaultRhythmReadout;
    const wdBars = Array.from(svg.querySelectorAll<HTMLElement>('[data-wd-key]'));
    const activeWdKey = pinnedW ? pinnedW.key : bestWd.key;
    const wdIdx = wdBars.findIndex((n) => n.dataset.wdKey === activeWdKey);
    setRovingFocus(wdBars, wdIdx >= 0 ? wdIdx : wdBars.length - 1, false);
  }

  callout.hidden = !bestWd;
  if (bestWd && dipWd && bestWd.key !== dipWd.key && activeWds.length >= 2) {
    callout.className = 'ins-callout is-sage';
    callout.textContent = `Strongest on ${bestWd.name} (${formatDurationCompact(bestWd.avgMinutes)}/d) and lightest on ${dipWd.name} (${formatDurationCompact(dipWd.avgMinutes)}/d) — tune your Weekly Rhythm in Settings if needed.`;
  } else if (bestWd) {
    callout.className = 'ins-callout';
    callout.textContent = `${bestWd.name} averages ${formatDurationCompact(bestWd.avgMinutes)}/d${bestWd.configuredUnit === 'minutes' ? '' : ` (${bestWd.avgBlocks} blk/d)`}. Log more weekdays to see your full Mon–Sun curve.`;
  }
}

function formatSignedDelta(mins: number): string {
  if (mins === 0) return 'Same as prior 7d';
  return `${mins > 0 ? '+' : '−'}${formatDurationCompact(Math.abs(mins))} vs prior 7d`;
}

export function renderWeeklyBaseline(data: InsightsResult): void {
  const { weeklyRecap, usualBand, last14Days } = data;
  const { thisWeek, prevWeek, deltaMinutes, deltaFloors } = weeklyRecap;
  insightsChartCache.baselineMap = new Map(last14Days.map((d) => [d.key, d]));

  const wkTarget = Math.max(0, 7 - (thisWeek.restDays || 0));
  const wkStrong = wkTarget > 0 && thisWeek.floorsMet >= Math.min(5, wkTarget);
  const pill = byId('ins-week-pill');
  const deltaShort = prevWeek.minutes > 0
    ? ` · ${deltaMinutes >= 0 ? '+' : '−'}${formatDurationCompact(Math.abs(deltaMinutes))}`
    : '';
  pill.textContent = wkTarget === 0
    ? `Rest week${deltaShort}`
    : `${thisWeek.floorsMet}/${wkTarget} floors${deltaShort}`;
  pill.className = 'count-pill' + (wkStrong ? ' count-pill-sage' : '');

  const floorSub = prevWeek.activeDays > 0
    ? (deltaFloors === 0 ? 'Even vs prior 7d' : `${deltaFloors > 0 ? '+' : ''}${deltaFloors} vs prior 7d`)
    : `${thisWeek.activeDays} active ${thisWeek.activeDays === 1 ? 'day' : 'days'}`;

  const bandVal = usualBand.ready
    ? `${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}`
    : 'Building';
  const bandSub = usualBand.ready
    ? `Median ${formatDurationCompact(usualBand.p50)} · ${usualBand.sampleDays}d`
    : `${usualBand.sampleDays}/3 active days`;

  byId('ins-week-strip').replaceChildren(
    el('div', { className: 'recap-box col' },
      el('span', { className: 'corr-box-k' }, 'Last 7 Days'),
      el('span', { className: 'corr-box-v' }, formatDurationCompact(thisWeek.minutes)),
      el('span', { className: 'corr-box-s' }, prevWeek.minutes > 0 ? formatSignedDelta(deltaMinutes) : (thisWeek.blocks === 0 && thisWeek.minutes > 0 ? 'Partial focus' : `${thisWeek.blocks} ${thisWeek.blocks === 1 ? 'block' : 'blocks'}`))
    ),
    el('div', { className: 'recap-box col' + (wkStrong ? ' is-sage' : '') },
      el('span', { className: 'corr-box-k' }, '7d Floors'),
      el('span', { className: 'corr-box-v' }, wkTarget === 0 ? 'Rest' : `${thisWeek.floorsMet}/${wkTarget}`),
      el('span', { className: 'corr-box-s' }, floorSub)
    ),
    el('div', { className: 'recap-box col' },
      el('span', { className: 'corr-box-k' }, '14d Usual'),
      el('span', { className: 'corr-box-v' }, bandVal),
      el('span', { className: 'corr-box-s' }, bandSub)
    )
  );

  byId('ins-band-legend').hidden = !usualBand.ready;
  const wrap = byId('ins-baseline-wrap');
  const readout = byId('ins-baseline-readout');
  const callout = byId('ins-baseline-callout');
  const maxDayMin = last14Days.reduce((m, d) => Math.max(m, d.minutes), 0);

  if (maxDayMin === 0) {
    insightsUi.pinnedBaseKey = null;
    wrap.replaceChildren(el('div', { className: 'ins-empty' }, 'Log focus blocks across 3+ days to draw your 14-day usual range band.'));
    readout.hidden = true;
    callout.hidden = true;
    return;
  }

  const width = 460;
  const height = 158;
  const padL = 36;
  const padR = 8;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const yMax = Math.max(60, Math.ceil(Math.max(maxDayMin, usualBand.p75 || 0) / 30) * 30);
  const slotW = plotW / last14Days.length;
  const barW = Math.max(10, Math.floor(slotW * 0.62));
  const yOf = (mins: number): number => padT + plotH - (mins / yMax) * plotH;

  const svg = svgEl('svg', {
    class: 'ins-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `14-day daily focused minutes chart${usualBand.ready ? ` with usual range band from ${formatDurationCompact(usualBand.p25)} to ${formatDurationCompact(usualBand.p75)}` : ''}`
  });

  appendYGrid(svg, [0, Math.round(yMax / 2), yMax], yOf, padL, width - padR, formatDurationCompact);

  if (usualBand.ready && usualBand.p25 !== null && usualBand.p50 !== null && usualBand.p75 !== null) {
    const yTop = yOf(usualBand.p75);
    const yBot = yOf(usualBand.p25);
    const bandH = Math.max(2, yBot - yTop);
    svg.append(svgEl('rect', {
      x: padL, y: yTop.toFixed(1), width: plotW, height: bandH.toFixed(1),
      class: 'svg-band-fill'
    }, svgEl('title', null, `14-day usual range (25th–75th pct): ${formatDurationCompact(usualBand.p25)} – ${formatDurationCompact(usualBand.p75)}`)));
    svg.append(svgEl('line', { x1: padL, y1: yTop.toFixed(1), x2: width - padR, y2: yTop.toFixed(1), class: 'svg-band-edge' }));
    svg.append(svgEl('line', { x1: padL, y1: yBot.toFixed(1), x2: width - padR, y2: yBot.toFixed(1), class: 'svg-band-edge' }));
    const yMed = yOf(usualBand.p50);
    svg.append(svgEl('line', { x1: padL, y1: yMed.toFixed(1), x2: width - padR, y2: yMed.toFixed(1), class: 'svg-band-med' }));
  }

  let labeledMonth = '';
  last14Days.forEach((d, idx) => {
    const x = padL + idx * slotW + (slotW - barW) / 2;
    if (d.minutes > 0) {
      const h = Math.max(3, (d.minutes / yMax) * plotH);
      const y = Math.max(padT, padT + plotH - h);
      const cls = (d.floorMet ? 'svg-bar-focus' : 'svg-bar-partial') + (d.isToday ? ' svg-bar-today' : '') + ' svg-hit';
      const baseLbl = formatBaselineDaySummary(d);
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: y.toFixed(1), width: barW, height: Math.min(plotH, h).toFixed(1),
        rx: 2.5, role: 'button', tabindex: '-1', 'aria-label': baseLbl,
        class: cls, 'data-base-key': d.key
      }, svgEl('title', null, baseLbl)));
    }
    if (idx % 2 === 1 || d.isToday) {
      let tickTxt = d.isToday ? 'Now' : String(d.dayNum);
      if (!d.isToday && d.monthShort && d.monthShort !== labeledMonth) {
        tickTxt = `${d.monthShort} ${d.dayNum}`;
        labeledMonth = d.monthShort;
      }
      appendXLabel(svg, x + barW / 2, height, tickTxt);
    }
  });

  wrap.replaceChildren(svg);
  readout.hidden = false;
  const lastBaseDay = last14Days[last14Days.length - 1];
  insightsChartCache.defaultBaselineReadout = lastBaseDay ? formatBaselineDaySummary(lastBaseDay) : '';
  const rawPinnedB = insightsUi.pinnedBaseKey ? insightsChartCache.baselineMap.get(insightsUi.pinnedBaseKey) : null;
  const pinnedB = (rawPinnedB && rawPinnedB.minutes > 0) ? rawPinnedB : null;
  if (insightsUi.pinnedBaseKey && !pinnedB) insightsUi.pinnedBaseKey = null;
  readout.textContent = pinnedB ? formatBaselineDaySummary(pinnedB) : insightsChartCache.defaultBaselineReadout;
  const baseBars = Array.from(svg.querySelectorAll<HTMLElement>('[data-base-key]'));
  const baseIdx = pinnedB ? baseBars.findIndex((n) => n.dataset.baseKey === pinnedB.key) : baseBars.length - 1;
  setRovingFocus(baseBars, baseIdx >= 0 ? baseIdx : baseBars.length - 1, false);

  callout.hidden = false;
  if (!usualBand.ready) {
    callout.className = 'ins-callout';
    callout.textContent = `Usual range unlocks after 3 active days in the last 14 days (${usualBand.sampleDays}/3 logged).`;
  } else if (usualBand.status === 'above') {
    callout.className = 'ins-callout is-sage';
    callout.textContent = `This week's active-day average (${formatDurationCompact(usualBand.weekAvgMin)}) sits above your 14-day usual range (${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}).`;
  } else if (usualBand.status === 'inside') {
    callout.className = 'ins-callout is-sage';
    callout.textContent = `Steady cadence: active-day average (${formatDurationCompact(usualBand.weekAvgMin)}) sits cleanly inside your 14-day usual range (${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}).`;
  } else if (usualBand.status === 'idle') {
    callout.className = 'ins-callout';
    callout.textContent = `No blocks logged yet this week (14-day usual: ${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}/active day). Start with a 10/5 Ignition block.`;
  } else {
    callout.className = 'ins-callout';
    callout.textContent = getVoiceCopy(state.config.voice).insBaselineLighter(formatDurationCompact(usualBand.weekAvgMin), formatDurationCompact(usualBand.p25), formatDurationCompact(usualBand.p75));
  }
}

export function renderFocusQuality(data: InsightsResult): void {
  const fq = data.focusQuality;
  const pill = byId('ins-qual-pill');
  const distWrap = byId('ins-qual-dist');
  const pairsWrap = byId('ins-qual-pairs');
  const domWrap = byId('ins-qual-domains');
  const callout = byId('ins-qual-callout');

  if (fq.ratedCount === 0 || fq.avgRating === null) {
    pill.textContent = 'Unrated';
    pill.className = 'count-pill';
    const ghostWidths = ['76%', '58%', '40%', '22%', '12%'];
    const ghostLabels = ['5 · Deep', '4 · Solid', '3 · Steady', '2 · Scattered', '1 · Tough'];
    distWrap.replaceChildren(
      el('div', { className: 'ins-empty ins-empty-fill' },
        el('div', { className: 'ins-empty-title' }, 'No session quality ratings yet'),
        el('div', { className: 'ins-empty-sub' }, getRailModules(state).posture
          ? "Rate any block 1–5 in Active Rest or Today's Dayline to unlock posture, domain, and best-hour focus quality patterns."
          : "Rate any block 1–5 in Active Rest or Today's Dayline to unlock domain and best-hour focus quality patterns."),
        el('div', { className: 'qual-ghost col', 'aria-hidden': 'true' },
          ...ghostLabels.map((lbl, i) => {
            const bar = el('div', { className: 'qual-ghost-bar' });
            bar.style.width = ghostWidths[i] || '12%';
            return el('div', { className: 'qual-row' },
              el('span', { className: 'qual-lbl' }, lbl),
              el('div', { className: 'ins-bar-track flex-1' }, bar)
            );
          })
        )
      )
    );
    pairsWrap.replaceChildren();
    pairsWrap.hidden = true;
    domWrap.replaceChildren();
    domWrap.hidden = true;
    callout.hidden = true;
    return;
  }

  pill.textContent = `Avg ${fq.avgRating.toFixed(1)}/5 · ${fq.ratedCount} rated`;
  pill.className = 'count-pill' + (fq.avgRating >= 3.8 ? ' count-pill-sage' : '');

  const maxBucket = Math.max(1, ...fq.dist);
  const tierLabels = ['5 · Deep', '4 · Solid', '3 · Steady', '2 · Scattered', '1 · Tough'];
  distWrap.replaceChildren(...[5, 4, 3, 2, 1].map((score, i) => {
    const count = fq.dist[score - 1] ?? 0;
    const pct = Math.round((count / fq.ratedCount) * 100);
    const barW = count > 0 ? Math.max(4, Math.round((count / maxBucket) * 100)) : 0;
    const fill = el('div', { className: 'ins-bar-fill' + (score <= 2 ? ' is-muted' : '') });
    fill.style.width = `${barW}%`;
    return el('div', { className: 'qual-row' },
      el('span', { className: 'qual-lbl' }, tierLabels[i] || ''),
      el('div', { className: 'ins-bar-track flex-1', 'aria-hidden': 'true' }, fill),
      el('span', { className: 'ins-bar-val' }, `${count} (${pct}%)`)
    );
  }));

  const fmtQ = (b: RatingBucketSummary): string => b.avg !== null ? `${b.avg.toFixed(1)}/5` : '—';
  const fmtSub = (b: RatingBucketSummary): string => b.count > 0 ? `${b.count} ${b.count === 1 ? 'session' : 'sessions'}` : 'No ratings';
  const mods = getRailModules(state);
  const pairBoxes: HTMLElement[] = [];
  if (mods.posture) {
    pairBoxes.push(
      buildCorrBox({ k: 'Standing Focus', v: fmtQ(fq.byPosture.standing), s: fmtSub(fq.byPosture.standing) },
        (fq.byPosture.standing.avg || 0) >= (fq.byPosture.seated.avg || 0) && fq.byPosture.standing.count > 0),
      buildCorrBox({ k: 'Seated Focus', v: fmtQ(fq.byPosture.seated), s: fmtSub(fq.byPosture.seated) },
        (fq.byPosture.seated.avg || 0) > (fq.byPosture.standing.avg || 0))
    );
  }
  if (mods.sleep) {
    const hasNap = fq.byNap.napTaken.count > 0;
    pairBoxes.push(
      buildCorrBox({ k: 'Nap-Free Days', v: fmtQ(fq.byNap.napFree), s: fmtSub(fq.byNap.napFree) }, fq.byNap.napFree.count > 0),
      buildCorrBox({
        k: hasNap ? 'Nap Days' : 'Timed vs Manual',
        v: hasNap ? fmtQ(fq.byNap.napTaken) : fmtQ(fq.bySource.timer),
        s: hasNap
          ? fmtSub(fq.byNap.napTaken)
          : (fq.bySource.manual.count > 0 ? `Manual ${fmtQ(fq.bySource.manual)} (${fq.bySource.manual.count})` : `${fq.bySource.timer.count} timed`)
      }, false)
    );
  } else {
    pairBoxes.push(
      buildCorrBox({ k: 'Timed Blocks', v: fmtQ(fq.bySource.timer), s: fmtSub(fq.bySource.timer) }, true),
      buildCorrBox({ k: 'Manual Blocks', v: fmtQ(fq.bySource.manual), s: fmtSub(fq.bySource.manual) }, false)
    );
  }
  pairsWrap.hidden = pairBoxes.length === 0;
  pairsWrap.replaceChildren(...pairBoxes);

  if (fq.byDomain.length > 0) {
    domWrap.hidden = false;
    domWrap.replaceChildren(
      el('span', { className: 'kicker' }, 'Focus Quality by Domain'),
      el('div', { className: 'qual-dom-list row-wrap' }, ...fq.byDomain.slice(0, 6).map((d) =>
        el('span', { className: 'qual-dom-pill row', title: `${d.goalName} · ${d.name} (${d.ratingCount} rated)` },
          el('span', { className: 'fw-600' }, d.name),
          el('span', { className: 'mono txt-sage fw-600' }, `${(d.avgRating ?? 0).toFixed(1)}/5`),
          el('span', { className: 'muted txt-xs' }, `(${d.ratingCount})`)
        )
      ))
    );
  } else {
    domWrap.hidden = true;
    domWrap.replaceChildren();
  }

  if (fq.bestHour && fq.bestHour.avgRating !== null) {
    callout.hidden = false;
    callout.className = 'ins-callout is-sage';
    callout.textContent = `Sharpest focus window: ${fq.bestHour.span} (avg ${fq.bestHour.avgRating.toFixed(1)}/5 across ${fq.bestHour.ratingCount} rated ${fq.bestHour.ratingCount === 1 ? 'session' : 'sessions'}).`;
  } else {
    callout.hidden = true;
  }
}

function buildCorrBox(b: CorrBoxSpec, isSage: boolean): HTMLDivElement {
  return el('div', { className: 'corr-box col' + (isSage ? ' is-sage' : '') },
    el('span', { className: 'corr-box-k' }, b.k),
    el('span', { className: 'corr-box-v' },
      b.v,
      b.u && el('span', { className: 'corr-unit' }, b.u)
    ),
    el('span', { className: 'corr-box-s' }, b.s)
  );
}

function buildCorrCard(
  title: string,
  left: CorrBoxSpec,
  right: CorrBoxSpec,
  note: string,
  extra: HTMLElement | null = null
): HTMLDivElement {
  return el('div', { className: 'corr-card col' },
    el('h3', { className: 'corr-head' }, title),
    el('div', { className: 'corr-pair' }, buildCorrBox(left, true), buildCorrBox(right, false)),
    extra,
    el('p', { className: 'corr-note' }, note)
  );
}

export function renderPlannedActualCard(data: InsightsResult): void {
  const pa = data.plannedActual;
  const pill = byId('ins-pa-pill');
  const grid = byId('ins-pa-grid');
  const barWrap = byId('ins-pa-bar-wrap');
  const callout = byId('ins-pa-callout');

  if (!pa || (pa.inscribedCount === 0 && pa.sketchedPendingPast === 0 && pa.restBlocksCount === 0)) {
    pill.textContent = 'No data';
    pill.className = 'count-pill';
    grid.replaceChildren();
    barWrap.replaceChildren(el('div', { className: 'ins-empty' }, 'Complete focus blocks or sketch planned slots on the Dayline to see Planned vs. Actual duration & cadence calibration.'));
    callout.hidden = true;
    return;
  }

  const ratioPct = pa.completionRatioPct;
  const varMin = pa.varianceMinutes;
  const varLabel = varMin === 0 ? 'On target' : `${varMin > 0 ? '+' : '−'}${formatDurationCompact(Math.abs(varMin))}`;
  pill.textContent = ratioPct !== null ? `${ratioPct}% of planned` : `${pa.restBlocksCount} rest`;
  pill.className = 'count-pill' + (ratioPct !== null && ratioPct >= 85 && ratioPct <= 115 ? ' count-pill-sage' : '');

  const adherenceVal = pa.sketchedAdherencePct !== null ? `${pa.sketchedAdherencePct}%` : '—';
  const adherenceSub = (pa.sketchedDone + pa.sketchedPendingPast) > 0
    ? `${pa.sketchedDone}/${pa.sketchedDone + pa.sketchedPendingPast} sketches completed${pa.avgStartShiftMin !== null ? ` · ${pa.avgStartShiftMin >= 0 ? '+' : '−'}${Math.abs(pa.avgStartShiftMin)}m start` : ''}`
    : 'Sketch blocks on Dayline or Plan';

  const otOrRestVal = pa.overtimeCount > 0
    ? `+${formatDurationCompact(pa.overtimeMinutes)}`
    : (pa.restBlocksCount > 0 ? formatDurationCompact(pa.restMinutesTotal) : '0m');
  const otOrRestK = pa.overtimeCount > 0 ? 'Overtime Extension' : 'Screen-Free Rest';
  const otOrRestSub = pa.overtimeCount > 0
    ? `${pa.overtimeCount} ${pa.overtimeCount === 1 ? 'block' : 'blocks'} ran past target${pa.restBlocksCount > 0 ? ` · ${formatDurationCompact(pa.restMinutesTotal)} rest` : ''}`
    : (pa.restBlocksCount > 0 ? `${pa.restBlocksCount} recorded ${pa.restBlocksCount === 1 ? 'break' : 'breaks'}` : 'No overtime extensions');

  grid.replaceChildren(
    el('div', { className: 'recap-box col' + (ratioPct !== null && ratioPct >= 85 && ratioPct <= 115 ? ' is-sage' : '') },
      el('span', { className: 'corr-box-k' }, 'Actual vs. Planned'),
      el('span', { className: 'corr-box-v' }, pa.plannedMinutes > 0 ? `${formatDurationCompact(pa.actualMinutes)} / ${formatDurationCompact(pa.plannedMinutes)}` : '—'),
      el('span', { className: 'corr-box-s mono' }, pa.plannedMinutes > 0 ? `${varLabel} across ${pa.inscribedCount} ${pa.inscribedCount === 1 ? 'block' : 'blocks'}` : 'No timed target yet')
    ),
    el('div', { className: 'recap-box col' + (pa.sketchedAdherencePct !== null && pa.sketchedAdherencePct >= 70 ? ' is-sage' : '') },
      el('span', { className: 'corr-box-k' }, 'Dayline Follow-Through'),
      el('span', { className: 'corr-box-v' }, adherenceVal),
      el('span', { className: 'corr-box-s' }, adherenceSub)
    ),
    el('div', { className: 'recap-box col' },
      el('span', { className: 'corr-box-k' }, otOrRestK),
      el('span', { className: 'corr-box-v' }, otOrRestVal),
      el('span', { className: 'corr-box-s' }, otOrRestSub)
    )
  );

  if (pa.plannedMinutes > 0) {
    const maxRef = Math.max(pa.plannedMinutes, pa.actualMinutes, 1);
    const pW = Math.max(8, (pa.plannedMinutes / maxRef) * 380);
    const aW = Math.max(4, (pa.actualMinutes / maxRef) * 380);
    const actualCls = 'pa-actual-bar' + (ratioPct !== null && ratioPct > 115 ? ' is-over' : (ratioPct !== null && ratioPct < 80 ? ' is-under' : ''));
    barWrap.replaceChildren(
      svgEl('svg', {
        class: 'pa-svg', viewBox: '0 0 380 22', preserveAspectRatio: 'none', role: 'img',
        'aria-label': `Planned ${pa.plannedMinutes} minutes versus actual ${pa.actualMinutes} minutes (${ratioPct ?? 0}%)`
      },
        svgEl('rect', { x: 0, y: 2, width: 380, height: 8, rx: 4, class: 'pa-track' }),
        svgEl('rect', { x: 0, y: 2, width: pW.toFixed(1), height: 8, rx: 4, class: 'pa-planned-bar' },
          svgEl('title', null, `Planned: ${formatDurationCompact(pa.plannedMinutes)}`)),
        svgEl('rect', { x: 0, y: 12, width: 380, height: 8, rx: 4, class: 'pa-track' }),
        svgEl('rect', { x: 0, y: 12, width: aW.toFixed(1), height: 8, rx: 4, class: actualCls },
          svgEl('title', null, `Actual: ${formatDurationCompact(pa.actualMinutes)} (${ratioPct ?? 0}%)`))
      )
    );
  } else {
    barWrap.replaceChildren();
  }

  let note = '';
  let tone = '';
  if (ratioPct !== null && ratioPct > 115 && pa.inscribedCount >= 2) {
    note = `Sessions average ${ratioPct}% of planned length (+${formatDurationCompact(varMin)}) — consider nudging your default Focus duration slightly upward.`;
    tone = ' is-sage';
  } else if (ratioPct !== null && ratioPct < 80 && pa.inscribedCount >= 2) {
    note = `Completed blocks average ${ratioPct}% of planned length — shorter 15–25m focus targets often feel steadier to finish cleanly.`;
  } else if (pa.sketchedAdherencePct !== null && pa.sketchedAdherencePct >= 75) {
    note = `Strong Dayline follow-through (${pa.sketchedAdherencePct}% of sketched blocks completed${pa.avgStartShiftMin !== null ? `, avg ${pa.avgStartShiftMin >= 0 ? '+' : '−'}${Math.abs(pa.avgStartShiftMin)}m from planned start` : ''}).`;
    tone = ' is-sage';
  } else if (ratioPct !== null) {
    note = `Planned and actual durations stay closely calibrated (${ratioPct}% across ${pa.inscribedCount} ${pa.inscribedCount === 1 ? 'block' : 'blocks'}).`;
    tone = ' is-sage';
  }
  callout.hidden = !note;
  callout.className = `ins-callout${tone}`;
  callout.textContent = note;
}

export function renderCorrelations(data: InsightsResult): void {
  byId('ins-corr-pill').textContent = `${data.engagedDays} active ${data.engagedDays === 1 ? 'day' : 'days'}`;
  const { napFree, napTaken, highFric, lowFric } = data.correlations;
  const isMinUnit = sanitizeFloorUnit(state.config.floorUnit) === 'minutes';
  const fmtAvg = (st: CorrelationStatBucket): string => st.days > 0
    ? (isMinUnit ? formatDurationCompact(st.minutes / st.days) : (st.blocks / st.days).toFixed(1))
    : '—';
  const fmtUnit = (st: CorrelationStatBucket): string => st.days > 0 ? (isMinUnit ? '/d' : 'blk/d') : '';
  const fmtSub = (st: CorrelationStatBucket, emptyLbl: string): string => st.days > 0
    ? (isMinUnit ? `${(st.blocks / st.days).toFixed(1)} blk/d · ${st.days}d` : `${formatDurationCompact(st.minutes / st.days)}/d · ${st.days}d`)
    : emptyLbl;

  const vc = getVoiceCopy(state.config.voice);
  const ruleTotal = getFrictionRules(state).length;
  const highMin = getHighFrictionMin(state);
  let napNote = vc.insCorrNapEmpty;
  if (napFree.days > 0 && napTaken.days > 0) {
    if (isMinUnit) {
      const diffMin = Math.round((napFree.minutes / napFree.days) - (napTaken.minutes / napTaken.days));
      napNote = diffMin >= 10
        ? `Nap-free days average +${formatDurationCompact(diffMin)}/day more focus than nap days.`
        : (diffMin <= -10
            ? `Nap days averaged +${formatDurationCompact(Math.abs(diffMin))}/day more focus in this window.`
            : 'Output is similar across nap-free and nap days so far.');
    } else {
      const diff = (napFree.blocks / napFree.days) - (napTaken.blocks / napTaken.days);
      napNote = diff >= 0.2
        ? `Nap-free days average +${diff.toFixed(1)} more blocks/day than nap days.`
        : (diff <= -0.2
            ? vc.insCorrNapHigher(Math.abs(diff).toFixed(1))
            : 'Output is similar across nap-free and nap days so far.');
    }
  } else if (napFree.days > 0) {
    napNote = `100% nap-free across ${napFree.days} active ${napFree.days === 1 ? 'day' : 'days'} in this window.`;
  }

  let fricNote = vc.insCorrCuesEmpty(highMin, ruleTotal);
  if (highFric.days > 0 && lowFric.days > 0) {
    if (isMinUnit) {
      const diffMin = Math.round((highFric.minutes / highFric.days) - (lowFric.minutes / lowFric.days));
      fricNote = diffMin >= 10
        ? `Days with ≥${highMin}/${ruleTotal} workspace cues average +${formatDurationCompact(diffMin)}/day more focus.`
        : (diffMin <= -10
            ? `Lower-cue days averaged +${formatDurationCompact(Math.abs(diffMin))}/day more focus in this window.`
            : vc.insCorrCuesEven);
    } else {
      const diff = (highFric.blocks / highFric.days) - (lowFric.blocks / lowFric.days);
      fricNote = diff >= 0.2
        ? vc.insCorrCuesPos(highMin, ruleTotal, diff.toFixed(1))
        : (diff <= -0.2
            ? vc.insCorrCuesNeg(Math.abs(diff).toFixed(1))
            : vc.insCorrCuesEven);
    }
  } else if (highFric.days > 0) {
    fricNote = vc.insCorrCuesAll(highFric.days, highMin, ruleTotal);
  }

  const totalPos = data.totalStanding + data.seatedBlocks;
  const standPct = totalPos > 0 ? Math.round((data.totalStanding / totalPos) * 100) : 0;
  const seatPct = totalPos > 0 ? (100 - standPct) : 0;
  const standSeg = el('div', { className: 'split-seg-stand' });
  standSeg.style.width = `${standPct}%`;
  const seatSeg = el('div', { className: 'split-seg-seat' });
  seatSeg.style.width = `${seatPct}%`;
  const splitBar = el('div', { className: 'split-bar', 'aria-hidden': 'true' }, standSeg, seatSeg);
  const posNote = totalPos === 0
    ? vc.insCorrPosEmpty
    : (standPct === 0
        ? vc.insCorrPosSeated
        : `${standPct}% Standing (${formatDurationCompact(data.standingMinutes)}) · ${seatPct}% Seated (${formatDurationCompact(data.seatedMinutes)}).`);

  const mods = getRailModules(state);
  const cards: HTMLElement[] = [];
  if (mods.sleep) {
    cards.push(buildCorrCard(vc.insCorrNapCard,
      { k: 'Nap-Free', v: fmtAvg(napFree), u: fmtUnit(napFree), s: fmtSub(napFree, 'No days yet') },
      { k: vc.insCorrNapTaken, v: fmtAvg(napTaken), u: fmtUnit(napTaken), s: fmtSub(napTaken, 'None logged') },
      napNote));
  }
  if (mods.cues) {
    cards.push(buildCorrCard(vc.insCorrCuesCard(highMin, ruleTotal),
      { k: vc.insCorrCuesHigh(highMin), v: fmtAvg(highFric), u: fmtUnit(highFric), s: fmtSub(highFric, 'No days yet') },
      { k: vc.insCorrCuesLow(highMin), v: fmtAvg(lowFric), u: fmtUnit(lowFric), s: fmtSub(lowFric, 'No days yet') },
      fricNote));
  }
  if (mods.posture) {
    cards.push(buildCorrCard(vc.insCorrPosCard,
      { k: 'Standing', v: totalPos > 0 ? `${standPct}%` : '—', u: '', s: `${data.totalStanding} ${data.totalStanding === 1 ? 'block' : 'blocks'}` },
      { k: 'Seated', v: totalPos > 0 ? `${seatPct}%` : '—', u: '', s: `${data.seatedBlocks} ${data.seatedBlocks === 1 ? 'block' : 'blocks'}` },
      posNote, splitBar));
  }
  byId('ins-corr-card').hidden = cards.length === 0;
  const grid = byId('ins-corr-grid');
  grid.classList.toggle('is-cols-1', cards.length === 1);
  grid.classList.toggle('is-cols-2', cards.length === 2);
  grid.replaceChildren(...cards);
}
