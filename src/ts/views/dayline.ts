/* =========================================================================
 * 5A-2. REUSABLE INTERACTIVE DAYLINE ENGINE (PURE SVG, ZERO INLINE STYLE)
 * ========================================================================= */
import {
  BLOCK_BUCKETS,
  BLOCK_BUCKET_META
} from '../core/constants';
import {
  clampInt,
  formatDayWindowSpan,
  formatLogicalClock,
  formatMinAsClock,
  formatTimeFromTs,
  fromLogicalDayMin,
  isOneOf,
  isValidIsoDate,
  isValidRating,
  toLogicalDayMin
} from '../core/utils';
import {
  btnEl,
  buildRatingPills,
  byButton,
  byId,
  byIdOrNull,
  byInput,
  bySelect,
  el,
  getData,
  setActiveTab,
  setData,
  shouldDeferDomRefresh,
  svgEl
} from '../core/dom';
import {
  getBlockDayInterval,
  sanitizeDayCutoff
} from '../core/schema';
import {
  activeDateKey,
  findDomainById,
  resolveBlockLabels,
  state
} from '../core/store';
import {
  computeOpenPockets,
  packOverlapLanes
} from '../core/calendar';
import {
  computeEffectiveDayWindow,
  computeEnergyTide,
  getActiveDomain,
  getActiveGoal,
  getCrossMidnightSpillover,
  getDayProjection,
  getDaylineEventSpans,
  getDaylinePointMarkers,
  getUnscheduledBeads
} from '../core/selectors';
import { storage } from '../storage/engine';
import {
  focusUi,
  shellUi
} from '../runtime/state';
import {
  getLiveFocusTimelineSegment,
  getTimer,
  isBlockLiveActive
} from '../timer/engine';
import type {
  AccentToken,
  AnchoredFocusBlock,
  BlockBucket,
  BlockId,
  CrossMidnightSpillover,
  DayProjection,
  DaylineEventSpan,
  DaylineRenderContext,
  DaylineWindow,
  DeepReadonly,
  DomChild,
  EagerDomButtonId,
  EagerDomHtmlId,
  EagerDomId,
  EagerDomInputId,
  EagerDomSelectId,
  EnergyTide,
  IsoDateKey,
  LiveFocusTimelineSegment,
  OpenPocket,
  Posture,
  ReadonlyBeadFocusBlock,
  ReadonlyInscribedFocusBlock,
  ReadonlyPlannedFocusBlock,
  ReadonlyWorkspaceState
} from '../types/index';

interface RenderDaylineSvgOptions {
  stateRef?: ReadonlyWorkspaceState;
  dateKey?: IsoDateKey;
  density?: 'ribbon' | 'studio' | 'inspector' | 'week';
  interactive?: boolean;
  selectedId?: BlockId | null;
  todayKey?: IsoDateKey;
  nowMs?: number;
  nowMin?: number;
  projection?: DayProjection;
  liveSeg?: LiveFocusTimelineSegment | null;
  spillover?: CrossMidnightSpillover | null;
  win?: DaylineWindow;
  eventSpans?: DaylineEventSpan[];
  energyTide?: EnergyTide | null;
  pockets?: OpenPocket[];
}

interface BlockComposerFieldIds {
  pinnedBtnId: EagerDomButtonId;
  beadBtnId: EagerDomButtonId;
  startFieldId: EagerDomHtmlId;
  bucketFieldId: EagerDomHtmlId;
  bucketSelId: EagerDomSelectId;
  startInputId: EagerDomInputId;
  durInputId: EagerDomInputId;
  intentInputId: EagerDomInputId;
}

interface RenderTodayDaylineOptions {
  pulseOnly?: boolean;
  wakeNonInput?: boolean;
}

interface RenderDaylinePulseOptions {
  wakeNonInput?: boolean;
}

type PlanPulseHandler = (
  force: boolean,
  nextKey: string,
  lastKey: string,
  wakeNonInput: boolean
) => void;

interface DaylineSvgBlockOptions {
  vertical: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  className: string;
  accentToken: AccentToken | string;
  ariaLabel: string;
  blockId: string;
  interactive?: boolean;
  resizable: boolean;
  posture: Posture;
  labelText: string;
  edgeWeight?: number;
}

interface DaylineHorizontalGeom {
  spanMin: number;
  firstHr: number;
  lastHr: number;
  totalHrs: number;
  hasMidnightSeam: boolean;
  width: number;
  spanClass: string;
  trackX: number;
  trackW: number;
  lblStep: number;
}

let lastDaylinePulseKey = '';
let lastPlanPulseKey = '';
let daylineDragActive = false;
let daylineHatchSeq = 0;
let planPulseHandler: PlanPulseHandler | null = null;
let focusListPulseHandler: (() => void) | null = null;

export function markDaylinePulseRendered(nowMs = Date.now()): void {
  lastDaylinePulseKey = buildDaylinePulseKey(nowMs);
}

export function markPlanPulseRendered(nowMs = Date.now()): void {
  lastPlanPulseKey = buildDaylinePulseKey(nowMs);
}

export function resetDaylinePulseCache(): void {
  lastDaylinePulseKey = '';
  lastPlanPulseKey = '';
  daylineDragActive = false;
}

export function isDaylineDragActive(): boolean { return daylineDragActive; }
export function setDaylineDragActive(active: boolean): void { daylineDragActive = Boolean(active); }

export function registerPlanPulseHandler(fn: PlanPulseHandler | null): void {
  planPulseHandler = typeof fn === 'function' ? fn : null;
}

export function registerFocusListPulseHandler(fn: (() => void) | null): void {
  focusListPulseHandler = typeof fn === 'function' ? fn : null;
}

const DL_TIDE_CLASSES = ['', 'dl-tide-1', 'dl-tide-2', 'dl-tide-3', 'dl-tide-4'] as const;
const DL_RATE_CLASSES = ['', 'dl-rate-1', 'dl-rate-2', 'dl-rate-3', 'dl-rate-4', 'dl-rate-5'] as const;

export function getEnergyTideClass(intensity: number): string {
  if (!Number.isFinite(intensity) || intensity <= 0) return '';
  if (intensity > 0.75) return DL_TIDE_CLASSES[4];
  if (intensity > 0.45) return DL_TIDE_CLASSES[3];
  if (intensity > 0.2) return DL_TIDE_CLASSES[2];
  return DL_TIDE_CLASSES[1];
}

export function getBucketLabel(bucket: BlockBucket | null | undefined): string {
  return isOneOf(BLOCK_BUCKETS, bucket) ? BLOCK_BUCKET_META[bucket].label : 'Anytime';
}

export function getNowLocalMin(nowMs = Date.now(), cutoffMin: number | null | undefined = 0): number {
  const dt = new Date(nowMs);
  const civilMin = dt.getHours() * 60 + dt.getMinutes() + dt.getSeconds() / 60;
  const cut = sanitizeDayCutoff(cutoffMin);
  return (cut > 0 && civilMin < cut) ? (civilMin + 1440) : civilMin;
}

export function getDefaultSketchStartMin(cutoffMin: number | null | undefined = state?.config?.dayCutoffMin, nowMs = Date.now()): number {
  const cut = sanitizeDayCutoff(cutoffMin);
  const maxL = 1440 + cut - 5;
  const rounded = Math.ceil(getNowLocalMin(nowMs, cut) / 15) * 15;
  return fromLogicalDayMin(Math.min(maxL, rounded));
}

export function formatPlannedStartLabel(plannedStartMin: number, cutoffMin: number | null | undefined = state?.config?.dayCutoffMin): string {
  const cut = sanitizeDayCutoff(cutoffMin);
  const logical = toLogicalDayMin(plannedStartMin, cut);
  return formatLogicalClock(logical, logical >= 1440);
}

export function isPlannedSketchPassed(
  blk: ReadonlyPlannedFocusBlock | null | undefined,
  dateKey: IsoDateKey,
  todayKey: IsoDateKey,
  nowMin: number,
  cutoffMin: number | null | undefined = state?.config?.dayCutoffMin
): boolean {
  if (!blk || blk.state !== 'anchored') return false;
  if (dateKey !== todayKey) return false;
  if (isBlockLiveActive(blk.id)) return false;
  return toLogicalDayMin(blk.plannedStartMin, cutoffMin) < Math.floor(nowMin);
}

export function sortPlannedBlocks(
  blocks: readonly ReadonlyPlannedFocusBlock[] | null | undefined,
  cutoffMin: number | null | undefined = state?.config?.dayCutoffMin
): ReadonlyPlannedFocusBlock[] {
  const cut = sanitizeDayCutoff(cutoffMin);
  return [...(blocks || [])].sort((a, b) => {
    const am = a.state === 'anchored' ? toLogicalDayMin(a.plannedStartMin, cut) : 1900;
    const bm = b.state === 'anchored' ? toLogicalDayMin(b.plannedStartMin, cut) : 1900;
    if (am !== bm) return am - bm;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function truncateSvgLabel(text: string, maxPx: number): string {
  const clean = String(text || '').trim();
  if (!clean || maxPx < 28) return '';
  const maxChars = Math.max(3, Math.floor(maxPx / 6.6));
  return clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
}

export function buildDaylineElapsedPath(
  vertical: boolean,
  trackX: number,
  trackY: number,
  trackW: number,
  trackH: number,
  nowPos: number
): string {
  const x0 = trackX + 0.5;
  const y0 = trackY + 0.5;
  const f = (n: number): string => n.toFixed(1);
  if (vertical) {
    const w = trackW - 1;
    const maxH = trackH - 1;
    const h = Math.min(maxH, nowPos - y0);
    if (h <= 0.5) return '';
    const rt = Math.min(5.5, h, w / 2);
    const rb = h >= maxH - 0.5 ? rt : 0;
    const x1 = x0 + w;
    const y1 = y0 + h;
    return rb > 0
      ? `M ${f(x0 + rt)} ${f(y0)} H ${f(x1 - rt)} Q ${f(x1)} ${f(y0)} ${f(x1)} ${f(y0 + rt)} V ${f(y1 - rb)} Q ${f(x1)} ${f(y1)} ${f(x1 - rb)} ${f(y1)} H ${f(x0 + rb)} Q ${f(x0)} ${f(y1)} ${f(x0)} ${f(y1 - rb)} V ${f(y0 + rt)} Q ${f(x0)} ${f(y0)} ${f(x0 + rt)} ${f(y0)} Z`
      : `M ${f(x0 + rt)} ${f(y0)} H ${f(x1 - rt)} Q ${f(x1)} ${f(y0)} ${f(x1)} ${f(y0 + rt)} V ${f(y1)} H ${f(x0)} V ${f(y0 + rt)} Q ${f(x0)} ${f(y0)} ${f(x0 + rt)} ${f(y0)} Z`;
  }
  const h = trackH - 1;
  const maxW = trackW - 1;
  const w = Math.min(maxW, nowPos - x0);
  if (w <= 0.5) return '';
  const rl = Math.min(5.5, w, h / 2);
  const rr = w >= maxW - 0.5 ? rl : 0;
  const x1 = x0 + w;
  const y1 = y0 + h;
  return rr > 0
    ? `M ${f(x0 + rl)} ${f(y0)} H ${f(x1 - rr)} Q ${f(x1)} ${f(y0)} ${f(x1)} ${f(y0 + rr)} V ${f(y1 - rr)} Q ${f(x1)} ${f(y1)} ${f(x1 - rr)} ${f(y1)} H ${f(x0 + rl)} Q ${f(x0)} ${f(y1)} ${f(x0)} ${f(y1 - rl)} V ${f(y0 + rl)} Q ${f(x0)} ${f(y0)} ${f(x0 + rl)} ${f(y0)} Z`
    : `M ${f(x0 + rl)} ${f(y0)} H ${f(x1)} V ${f(y1)} H ${f(x0 + rl)} Q ${f(x0)} ${f(y1)} ${f(x0)} ${f(y1 - rl)} V ${f(y0 + rl)} Q ${f(x0)} ${f(y0)} ${f(x0 + rl)} ${f(y0)} Z`;
}

function appendDaylineHatchDef(svg: SVGSVGElement, hatchId: string): void {
  const pat = svgEl('pattern', {
    id: hatchId, width: 8, height: 8,
    patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)'
  },
    svgEl('rect', { x: 0, y: 0, width: 8, height: 8, class: 'dl-hatch-bg' }),
    svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 8, class: 'dl-hatch-line' })
  );
  svg.append(svgEl('defs', null, pat));
}

export function buildDaylineRenderContext(
  dateKey: IsoDateKey,
  proj: DayProjection,
  s: ReadonlyWorkspaceState = state,
  nowMs = Date.now()
): DaylineRenderContext {
  const todayKey = activeDateKey;
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  const nowMin = getNowLocalMin(nowMs, cut);
  const isToday = dateKey === todayKey;
  const liveSeg = isToday ? getLiveFocusTimelineSegment(dateKey, nowMs) : null;
  const spillover = getCrossMidnightSpillover(s, dateKey);
  const win = computeEffectiveDayWindow(s, dateKey, proj, liveSeg, spillover, isToday ? nowMin : null);
  return { todayKey, nowMs, nowMin, isToday, liveSeg, spillover, win };
}

export function syncDurPresetChips(
  hostId: EagerDomId,
  attrName: string,
  curMin: number | string,
  readOnly = false
): void {
  const host = byIdOrNull(hostId);
  if (!host) return;
  const val = clampInt(curMin, 5, 180, 25);
  host.querySelectorAll<HTMLButtonElement>(`[data-${attrName}]`).forEach((btn) => {
    const num = Number(btn.getAttribute(`data-${attrName}`));
    const act = num === val;
    btn.classList.toggle('is-active', act);
    btn.setAttribute('aria-pressed', String(act));
    btn.disabled = Boolean(readOnly);
  });
}

function buildDaylineSvgBlock(opts: DaylineSvgBlockOptions): SVGGElement {
  const { vertical, x, y, w, h, className, accentToken, ariaLabel, blockId, interactive = true, resizable, posture, labelText, edgeWeight = 3 } = opts;
  const isInteractive = Boolean(interactive && blockId);
  const g = svgEl('g', {
    class: `dl-blk ${className}`,
    role: isInteractive ? 'button' : null,
    tabindex: isInteractive ? '0' : null,
    'data-accent': accentToken || 'sage',
    'data-dl-block-id': isInteractive ? blockId : null,
    'aria-label': isInteractive ? ariaLabel : null
  },
    svgEl('title', null, ariaLabel),
    svgEl('rect', {
      x: x.toFixed(1), y: y.toFixed(1),
      width: Math.max(4, w).toFixed(1), height: Math.max(4, h).toFixed(1),
      rx: 4, class: 'dl-blk-body'
    })
  );
  const ew = Math.max(3, edgeWeight);
  if (vertical) {
    g.append(svgEl('rect', { x: x.toFixed(1), y: y.toFixed(1), width: Math.max(4, w).toFixed(1), height: ew, rx: 1.5, class: 'dl-blk-edge' }));
  } else {
    g.append(svgEl('rect', { x: x.toFixed(1), y: y.toFixed(1), width: ew, height: Math.max(4, h).toFixed(1), rx: 1.5, class: 'dl-blk-edge' }));
  }
  if (posture === 'standing' && w >= 12 && h >= 14) {
    g.append(svgEl('rect', { x: (x + Math.max(4, w) - 6).toFixed(1), y: (y + 5).toFixed(1), width: 2, height: 9, rx: 1, class: 'dl-stand-tick' }));
  }
  const label = truncateSvgLabel(labelText, vertical ? (w - 16) : (w - ew - 11));
  const minLabelH = vertical ? 16 : 22;
  if (label && h >= minLabelH) {
    const lblY = vertical ? (h < 24 ? (y + h / 2 + 4) : (y + ew + 14)) : (y + h / 2 + 4);
    g.append(svgEl('text', { x: (x + (vertical ? 7 : ew + 4)).toFixed(1), y: lblY.toFixed(1), class: 'dl-blk-label' }, label));
  }
  if (resizable && isInteractive) {
    const bodyW = Math.max(4, w);
    const bodyH = Math.max(4, h);
    if (vertical) {
      g.append(svgEl('rect', {
        x: x.toFixed(1), y: (y + bodyH - 4).toFixed(1), width: bodyW.toFixed(1), height: 8,
        rx: 2, class: 'dl-blk-resize dl-blk-resize-v', 'data-dl-resize-id': blockId
      }));
    } else {
      g.append(svgEl('rect', {
        x: (x + bodyW - 4).toFixed(1), y: y.toFixed(1), width: 8, height: bodyH.toFixed(1),
        rx: 2, class: 'dl-blk-resize', 'data-dl-resize-id': blockId
      }));
    }
  }
  return g;
}

function getDaylineHorizontalGeom(win: DaylineWindow, density: 'ribbon' | 'studio' | 'inspector' | 'week' = 'ribbon'): DaylineHorizontalGeom {
  const spanMin = Math.max(60, win.endMin - win.startMin);
  const firstHr = Math.floor(win.startMin / 60);
  const lastHr = Math.ceil(win.endMin / 60);
  const totalHrs = Math.max(1, lastHr - firstHr);
  const hasMidnightSeam = win.startMin < 1440 && win.endMin > 1440;
  let width = 580;
  let spanClass = '';
  if ((density === 'ribbon' || density === 'week') && totalHrs > 20) {
    width = 860;
    spanClass = ' dl-svg-span-24';
  } else if ((density === 'ribbon' || density === 'week') && totalHrs > 17) {
    width = 720;
    spanClass = ' dl-svg-span-20';
  }
  const padStart = 14;
  const padEnd = 14;
  const trackX = padStart;
  const trackW = width - padStart - padEnd;
  const lblStep = totalHrs >= 14 ? 3 : 2;
  return { spanMin, firstHr, lastHr, totalHrs, hasMidnightSeam, width, spanClass, trackX, trackW, lblStep };
}

export function renderDaylineAxisSvg(win: DaylineWindow): SVGSVGElement {
  const g = getDaylineHorizontalGeom(win, 'week');
  const toX = (min: number): number => g.trackX + Math.max(0, Math.min(1, (min - win.startMin) / g.spanMin)) * g.trackW;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${g.width} 18`,
    class: `dl-svg-axis${g.spanClass}`,
    'aria-hidden': 'true'
  });
  for (let hr = g.firstHr; hr <= g.lastHr; hr += 1) {
    const pos = toX(hr * 60);
    const isMidnightSeam = hr === 24 && g.hasMidnightSeam;
    const isEdgeTick = hr === g.firstHr || hr === g.lastHr || isMidnightSeam;
    const nearEdgeTick = !isEdgeTick && (
      hr === g.firstHr + 1 || hr === g.lastHr - 1 || (g.hasMidnightSeam && Math.abs(hr - 24) === 1)
    );
    const major = isEdgeTick || (!nearEdgeTick && hr % g.lblStep === 0);
    if (!major) continue;
    const hrLbl = hr === 24 ? (win.endMin > 1440 ? '00' : '24') : String(hr % 24).padStart(2, '0');
    svg.append(svgEl('text', {
      x: pos.toFixed(1),
      y: '13',
      'text-anchor': hr === g.firstHr ? 'start' : (hr === g.lastHr ? 'end' : 'middle'),
      class: 'dl-hour-lbl'
    }, hrLbl));
  }
  return svg;
}

interface DaylineSvgGeom {
  readonly density: 'ribbon' | 'studio' | 'inspector' | 'week';
  readonly vertical: boolean;
  readonly isWeek: boolean;
  readonly spanMin: number;
  readonly firstHr: number;
  readonly lastHr: number;
  readonly hasMidnightSeam: boolean;
  readonly lblStep: number;
  readonly width: number;
  readonly height: number;
  readonly spanClass: string;
  readonly trackX: number;
  readonly trackY: number;
  readonly trackW: number;
  readonly trackH: number;
  readonly pxPerMin: number;
  readonly toPos: (min: number) => number;
  readonly clampSpan: (rawStart: number, rawLen: number, minLen: number) => { pos: number; len: number };
  readonly laneBox: (lane: number, laneCount: number, pad: number) => { offset: number; size: number };
}

function buildDaylineSvgGeom(
  win: DaylineWindow,
  density: 'ribbon' | 'studio' | 'inspector' | 'week'
): DaylineSvgGeom {
  const vertical = density === 'studio';
  const isWeek = density === 'week';
  const hg = getDaylineHorizontalGeom(win, density);
  const width = vertical ? 420 : hg.width;
  const spanClass = vertical ? '' : hg.spanClass;
  const height = vertical
    ? Math.max(400, Math.round((hg.spanMin / 60) * 38))
    : (isWeek ? 52 : (density === 'inspector' ? 72 : 89));
  const trackX = vertical ? 52 : hg.trackX;
  const trackY = vertical ? 12 : (isWeek ? 5 : (density === 'inspector' ? 20 : 24));
  const trackW = vertical ? (width - 62) : hg.trackW;
  const trackH = vertical ? (height - 24) : (isWeek ? 34 : (density === 'inspector' ? 34 : 50));
  const toPos = (min: number): number => {
    const ratio = Math.max(0, Math.min(1, (min - win.startMin) / hg.spanMin));
    return vertical ? (trackY + ratio * trackH) : (trackX + ratio * trackW);
  };
  const pxPerMin = (vertical ? trackH : trackW) / hg.spanMin;
  const trackStart = vertical ? trackY : trackX;
  const trackLimit = vertical ? (trackY + trackH) : (trackX + trackW);
  const clampSpan = (rawStart: number, rawLen: number, minLen: number): { pos: number; len: number } => {
    const len = Math.min(trackLimit - trackStart, Math.max(minLen, rawLen));
    const pos = Math.max(trackStart, Math.min(trackLimit - len, rawStart));
    return { pos, len };
  };
  const laneBox = (lane: number, laneCount: number, pad: number): { offset: number; size: number } => {
    const crossStart = (vertical ? trackX : trackY) + pad;
    const crossTotal = (vertical ? trackW : trackH) - pad * 2;
    const gap = laneCount > 1 ? 2 : 0;
    const size = Math.max(8, (crossTotal - gap * (laneCount - 1)) / laneCount);
    return { offset: crossStart + lane * (size + gap), size };
  };
  return {
    density, vertical, isWeek,
    spanMin: hg.spanMin, firstHr: hg.firstHr, lastHr: hg.lastHr, hasMidnightSeam: hg.hasMidnightSeam,
    lblStep: vertical ? 1 : hg.lblStep,
    width, height, spanClass, trackX, trackY, trackW, trackH, pxPerMin, toPos, clampSpan, laneBox
  };
}

function appendDaylineGridAndTide(
  svg: SVGSVGElement,
  g: DaylineSvgGeom,
  win: DaylineWindow,
  tide: EnergyTide | null,
  showNow: boolean,
  nowMin: number,
  interactive: boolean
): void {
  const { density, vertical, isWeek, firstHr, lastHr, hasMidnightSeam, lblStep, trackX, trackY, trackW, trackH, toPos } = g;
  svg.append(svgEl('rect', { x: trackX, y: trackY, width: trackW, height: trackH, rx: 6, class: 'dl-track-bg' }));
  if (showNow) {
    const elapsedD = buildDaylineElapsedPath(vertical, trackX, trackY, trackW, trackH, toPos(nowMin));
    if (elapsedD) svg.append(svgEl('path', { d: elapsedD, class: 'dl-elapsed-bg', 'aria-hidden': 'true' }));
  }
  const tideY = trackY + trackH + (isWeek ? 4 : (density === 'inspector' ? 5 : 6));
  const tickLen = (isWeek || density === 'inspector') ? 4 : 6;
  for (let hr = firstHr; hr <= lastHr; hr += 1) {
    const m = hr * 60;
    const pos = toPos(m);
    const isMidnightSeam = hr === 24 && hasMidnightSeam;
    const isEdgeTick = hr === firstHr || hr === lastHr || isMidnightSeam;
    const nearEdgeTick = !vertical && !isEdgeTick && (
      hr === firstHr + 1 || hr === lastHr - 1 || (hasMidnightSeam && Math.abs(hr - 24) === 1)
    );
    const major = isEdgeTick || (!nearEdgeTick && hr % lblStep === 0);
    const hrLbl = hr === 24 ? (win.endMin > 1440 ? '00' : '24') : String(hr % 24).padStart(2, '0');
    if (vertical) {
      svg.append(svgEl('line', {
        x1: trackX, y1: pos.toFixed(1), x2: trackX + trackW, y2: pos.toFixed(1),
        class: isMidnightSeam ? 'dl-midnight-line' : `dl-hour-line${major ? ' dl-hour-line-major' : ''}`
      }));
      if (hr < lastHr) {
        const halfPos = toPos(m + 30);
        svg.append(svgEl('line', {
          x1: trackX, y1: halfPos.toFixed(1), x2: trackX + trackW, y2: halfPos.toFixed(1),
          class: 'dl-half-line'
        }));
      }
      if (major) svg.append(svgEl('text', { x: (trackX - 20).toFixed(1), y: (pos + 3.5).toFixed(1), 'text-anchor': 'end', class: 'dl-hour-lbl' }, hrLbl));
      if (isMidnightSeam) svg.append(svgEl('text', { x: (trackX + trackW - 4).toFixed(1), y: (pos - 3).toFixed(1), 'text-anchor': 'end', class: 'dl-midnight-tag' }, '00:00 · +1'));
    } else {
      if (isMidnightSeam || (major && !isEdgeTick)) {
        svg.append(svgEl('line', {
          x1: pos.toFixed(1), y1: trackY, x2: pos.toFixed(1), y2: trackY + trackH,
          class: isMidnightSeam ? 'dl-midnight-line' : 'dl-hour-line dl-hour-line-major'
        }));
      } else if (!isEdgeTick) {
        svg.append(svgEl('line', { x1: pos.toFixed(1), y1: trackY, x2: pos.toFixed(1), y2: trackY + tickLen, class: 'dl-hour-tick' }));
        svg.append(svgEl('line', { x1: pos.toFixed(1), y1: trackY + trackH - tickLen, x2: pos.toFixed(1), y2: trackY + trackH, class: 'dl-hour-tick' }));
      }
      if (major && !isWeek) {
        svg.append(svgEl('text', {
          x: pos.toFixed(1), y: density === 'inspector' ? 12 : 14,
          'text-anchor': hr === firstHr ? 'start' : (hr === lastHr ? 'end' : 'middle'),
          class: 'dl-hour-lbl'
        }, hrLbl));
      }
      if (isMidnightSeam && lastHr > 25) svg.append(svgEl('text', { x: (pos + 3).toFixed(1), y: (trackY + 11).toFixed(1), class: 'dl-midnight-tag' }, '+1d'));
    }
    if (hr < lastHr) {
      const nextPos = toPos((hr + 1) * 60);
      const tideSlot = tide?.hours?.[hr % 24];
      const tideCls = tideSlot && tideSlot.minutes > 0 ? getEnergyTideClass(tideSlot.intensity) : '';
      if (tideCls && tideSlot) {
        const segLen = Math.max(3, nextPos - pos - 2);
        const tideTip = `${String(hr % 24).padStart(2, '0')}:00 rhythm · ${tideSlot.minutes}m focused${tideSlot.avgRating !== null ? ` · avg ${tideSlot.avgRating}/5` : ''}`;
        svg.append(svgEl('rect', vertical
          ? { x: (trackX - 10).toFixed(1), y: (pos + 1).toFixed(1), width: '4', height: segLen.toFixed(1), rx: '2', class: `dl-tide-bar ${tideCls}` }
          : { x: (pos + 1).toFixed(1), y: String(tideY), width: segLen.toFixed(1), height: '4', rx: '2', class: `dl-tide-bar ${tideCls}` },
          svgEl('title', null, tideTip)
        ));
      }
    }
    if (interactive && hr < lastHr) {
      const nextPos = toPos((hr + 1) * 60);
      const sA = vertical
        ? { x: trackX + 1, y: pos + 1, w: trackW - 2, h: Math.max(4, nextPos - pos - 2) }
        : { x: pos + 1, y: trackY + 1, w: Math.max(4, nextPos - pos - 2), h: trackH - 2 };
      const slotLbl = formatLogicalClock(m, m >= 1440);
      svg.append(svgEl('rect', {
        x: sA.x.toFixed(1), y: sA.y.toFixed(1), width: sA.w.toFixed(1), height: sA.h.toFixed(1),
        rx: 3, class: 'dl-slot-hit', role: 'button', tabindex: '0',
        'data-dl-slot-min': String(fromLogicalDayMin(m)), 'aria-label': `Plan block at ${slotLbl}`
      }, svgEl('title', null, `Click to plan at ${slotLbl}`)));
    }
  }
}

function appendDaylineTerrainAndPockets(
  svg: SVGSVGElement,
  g: DaylineSvgGeom,
  s: ReadonlyWorkspaceState,
  dateKey: IsoDateKey,
  todayKey: IsoDateKey,
  cut: number,
  nowMin: number,
  showNow: boolean,
  proj: DayProjection,
  win: DaylineWindow,
  eventSpans: readonly DaylineEventSpan[],
  hatchId: string,
  liveSeg: LiveFocusTimelineSegment | null,
  spillover: CrossMidnightSpillover | null,
  pocketsOverride: readonly OpenPocket[] | undefined,
  interactive: boolean
): void {
  const { vertical, trackX, trackY, trackW, trackH, pxPerMin, toPos, clampSpan, laneBox } = g;
  for (const placed of packOverlapLanes(eventSpans, (sp) => sp.startMin, (sp) => sp.endMin)) {
    const span = placed.item;
    const b = clampSpan(toPos(span.startMin), (span.endMin - span.startMin) * pxPerMin, 6);
    const lb = laneBox(placed.lane, placed.laneCount, 2);
    svg.append(svgEl('rect', {
      x: (vertical ? lb.offset : b.pos).toFixed(1), y: (vertical ? b.pos : lb.offset).toFixed(1),
      width: (vertical ? lb.size : b.len).toFixed(1), height: (vertical ? b.len : lb.size).toFixed(1),
      rx: 3, fill: `url(#${hatchId})`, class: 'dl-terrain-rect'
    }, svgEl('title', null, `${span.evt.title} (${formatLogicalClock(span.startMin, span.startMin >= 1440)}–${formatLogicalClock(span.endMin, span.endMin > 1440)})`)));
  }

  if (!interactive || dateKey < todayKey) return;
  const pockets = Array.isArray(pocketsOverride) ? pocketsOverride : computeOpenPockets(dateKey, proj.day, eventSpans, win, {
    cutoffMin: cut,
    focusMin: s.config.focusMin,
    restMin: s.config.restMin,
    liveSeg,
    spillover,
    minStartMin: showNow ? Math.ceil(nowMin / 5) * 5 : win.startMin
  });
  for (const pk of pockets) {
    const b = clampSpan(toPos(pk.startMin), (pk.endMin - pk.startMin) * pxPerMin, vertical ? 18 : 14);
    const px = vertical ? trackX + 4 : b.pos;
    const py = vertical ? b.pos : trackY + 4;
    const pw = vertical ? trackW - 8 : b.len;
    const ph = vertical ? b.len : trackH - 8;
    const tip = `${pk.label} (${formatLogicalClock(pk.startMin, pk.startMin >= 1440)}–${formatLogicalClock(pk.endMin, pk.endMin > 1440)}) — click to fill`;
    svg.append(svgEl('rect', { x: px.toFixed(1), y: py.toFixed(1), width: Math.max(8, pw).toFixed(1), height: Math.max(8, ph).toFixed(1), rx: '4', class: 'dl-pocket-outline' }));
    const chipText = `+ ${Math.min(6, pk.fitsCount)}×${pk.focusMin}m`;
    const chipW = Math.min(vertical ? (pw - 10) : (pw - 6), Math.max(64, chipText.length * 7.2 + 16));
    const chipH = 22;
    if ((vertical && ph >= 28 && pw >= 68) || (!vertical && pw >= 70 && ph >= 24)) {
      const cx = vertical ? (px + pw - chipW - 5) : (px + (pw - chipW) / 2);
      const cy = vertical ? (py + 5) : (py + (ph - chipH) / 2);
      svg.append(svgEl('g', {
        class: 'dl-pocket-group',
        role: 'button',
        tabindex: '0',
        'data-dl-pocket-start': String(pk.startMin),
        'data-dl-pocket-end': String(pk.endMin),
        'aria-label': tip
      },
        svgEl('title', null, tip),
        svgEl('rect', { x: cx.toFixed(1), y: cy.toFixed(1), width: chipW.toFixed(1), height: String(chipH), rx: '11', class: 'dl-pocket-hit' }),
        svgEl('text', { x: (cx + chipW / 2).toFixed(1), y: (cy + chipH / 2 + 3.8).toFixed(1), 'text-anchor': 'middle', class: 'dl-pocket-lbl' }, chipText)
      ));
    }
  }
}

function appendDaylineBlocksLayer(
  svg: SVGSVGElement,
  g: DaylineSvgGeom,
  s: ReadonlyWorkspaceState,
  dateKey: IsoDateKey,
  todayKey: IsoDateKey,
  cut: number,
  nowMin: number,
  proj: DayProjection,
  liveSeg: LiveFocusTimelineSegment | null,
  spillover: CrossMidnightSpillover | null,
  selectedId: BlockId | null,
  interactive: boolean
): void {
  const { vertical, trackX, trackY, trackW, trackH, pxPerMin, toPos, clampSpan, laneBox } = g;
  if (spillover) {
    const overMin = Math.max(1, spillover.endMin - spillover.startMin);
    const spillMark = spillover.startMin > 0 ? formatMinAsClock(spillover.startMin) : 'midnight';
    const b = clampSpan(toPos(spillover.startMin), overMin * pxPerMin, 8);
    const labels = resolveBlockLabels(spillover.block, s);
    svg.append(buildDaylineSvgBlock({
      vertical, x: vertical ? trackX + 4 : b.pos, y: vertical ? b.pos : trackY + 5,
      w: vertical ? trackW - 8 : b.len, h: vertical ? b.len : trackH - 10,
      className: 'dl-blk-spillover', accentToken: labels.accentToken,
      ariaLabel: `Continued from ${spillover.prevDateKey}: ${labels.goalName} (${overMin}m past ${spillMark})`,
      blockId: '', interactive: false, resizable: false, posture: spillover.block.posture, labelText: ''
    }));
  }

  const plannedRenderItems: Array<{ blk: DeepReadonly<AnchoredFocusBlock>; iv: DaylineWindow }> = [];
  for (const blk of sortPlannedBlocks(proj.plannedBlocks, cut)) {
    if (blk.state !== 'anchored') continue;
    if (liveSeg && liveSeg.blockId === blk.id) continue;
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) plannedRenderItems.push({ blk, iv });
  }
  for (const placed of packOverlapLanes(plannedRenderItems, (x) => x.iv.startMin, (x) => x.iv.endMin)) {
    const { blk, iv } = placed.item;
    const labels = resolveBlockLabels(blk, s);
    const passed = isPlannedSketchPassed(blk, dateKey, todayKey, nowMin, cut);
    const headline = blk.intent || labels.domainName;
    const b = clampSpan(toPos(iv.startMin), (iv.endMin - iv.startMin) * pxPerMin, vertical ? 18 : 12);
    const lb = laneBox(placed.lane, placed.laneCount, vertical ? 4 : 5);
    svg.append(buildDaylineSvgBlock({
      vertical, x: vertical ? lb.offset : b.pos, y: vertical ? b.pos : lb.offset,
      w: vertical ? lb.size : b.len, h: vertical ? b.len : lb.size,
      className: 'dl-blk-planned' + (passed ? ' dl-blk-passed' : '') + (selectedId === blk.id ? ' is-selected' : ''),
      accentToken: labels.accentToken,
      ariaLabel: `Planned ${blk.plannedMin}m at ${formatPlannedStartLabel(blk.plannedStartMin, cut)}: ${labels.goalName} · ${headline}${passed ? ' (earlier)' : ''}`,
      blockId: blk.id, interactive, resizable: interactive, posture: blk.posture, labelText: headline
    }));
  }

  for (const rBlk of (proj.restBlocks || [])) {
    const iv = getBlockDayInterval(rBlk, dateKey, cut);
    if (!iv) continue;
    const b = clampSpan(toPos(iv.startMin), (iv.endMin - iv.startMin) * pxPerMin, vertical ? 12 : 8);
    const rx = vertical ? trackX + 6 : b.pos;
    const ry = vertical ? b.pos : trackY + 6;
    const rw = vertical ? trackW - 12 : b.len;
    const rh = vertical ? b.len : trackH - 12;
    const midX = rx + rw / 2;
    const midY = ry + rh / 2;
    const restTitle = rBlk.intent || 'Screen-free rest';
    const restLabel = `Rest ${rBlk.actualMin}m at ${formatTimeFromTs(rBlk.startAt || rBlk.endAt)}: ${restTitle}`;
    svg.append(svgEl('g', {
      class: 'dl-rest-spacer' + (selectedId === rBlk.id ? ' is-selected' : ''),
      role: interactive ? 'button' : null,
      tabindex: interactive ? '0' : null,
      'data-dl-block-id': interactive ? rBlk.id : null,
      'aria-label': interactive ? restLabel : null
    },
      svgEl('title', null, restLabel),
      svgEl('rect', { x: rx.toFixed(1), y: ry.toFixed(1), width: Math.max(4, rw).toFixed(1), height: Math.max(4, rh).toFixed(1), rx: '3', class: 'dl-rest-band' }),
      vertical
        ? svgEl('line', { x1: midX.toFixed(1), y1: (ry + 3).toFixed(1), x2: midX.toFixed(1), y2: (ry + Math.max(6, rh) - 3).toFixed(1), class: 'dl-rest-bridge' })
        : svgEl('line', { x1: (rx + 3).toFixed(1), y1: midY.toFixed(1), x2: (rx + Math.max(6, rw) - 3).toFixed(1), y2: midY.toFixed(1), class: 'dl-rest-bridge' }),
      svgEl('circle', { cx: (vertical ? midX : rx + 3).toFixed(1), cy: (vertical ? ry + 3 : midY).toFixed(1), r: '2', class: 'dl-rest-cap' }),
      svgEl('circle', { cx: (vertical ? midX : rx + Math.max(6, rw) - 3).toFixed(1), cy: (vertical ? ry + Math.max(6, rh) - 3 : midY).toFixed(1), r: '2', class: 'dl-rest-cap' })
    ));
  }

  const inscribedRenderItems: Array<{ blk: ReadonlyInscribedFocusBlock; iv: DaylineWindow }> = [];
  for (const blk of proj.inscribedBlocks) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) inscribedRenderItems.push({ blk, iv });
  }
  for (const placed of packOverlapLanes(inscribedRenderItems, (x) => x.iv.startMin, (x) => x.iv.endMin)) {
    const { blk, iv } = placed.item;
    const labels = resolveBlockLabels(blk, s);
    const headline = blk.intent || labels.domainName;
    const b = clampSpan(toPos(iv.startMin), (iv.endMin - iv.startMin) * pxPerMin, vertical ? 18 : 8);
    const lb = laneBox(placed.lane, placed.laneCount, 4);
    const ratingBit = isValidRating(blk.rating) ? ` · ${blk.rating}/5` : '';
    const rateCls = isValidRating(blk.rating) ? ` ${DL_RATE_CLASSES[blk.rating]}` : '';
    const durCls = blk.actualMin >= 45 ? ' dl-dur-long' : (blk.actualMin < 20 ? ' dl-dur-short' : '');
    svg.append(buildDaylineSvgBlock({
      vertical, x: vertical ? lb.offset : b.pos, y: vertical ? b.pos : lb.offset,
      w: vertical ? lb.size : b.len, h: vertical ? b.len : lb.size,
      className: 'dl-blk-inscribed' + rateCls + durCls + (isValidRating(blk.rating) && blk.rating >= 4 ? ' is-high-rated' : '') + (selectedId === blk.id ? ' is-selected' : ''),
      accentToken: labels.accentToken,
      ariaLabel: `Completed ${blk.actualMin}m at ${formatTimeFromTs(blk.startAt || blk.endAt)}: ${labels.goalName} · ${headline}${ratingBit}`,
      blockId: blk.id, interactive, resizable: false, posture: blk.posture, labelText: headline,
      edgeWeight: blk.actualMin >= 45 ? 4 : 3
    }));
  }

  if (liveSeg) {
    const b = clampSpan(toPos(liveSeg.startMin), (liveSeg.endMin - liveSeg.startMin) * pxPerMin, vertical ? 18 : 12);
    const dom = findDomainById(liveSeg.goalId, liveSeg.domainId, s);
    const headline = liveSeg.intent || dom?.name || 'Focus';
    svg.append(buildDaylineSvgBlock({
      vertical, x: vertical ? trackX + 4 : b.pos, y: vertical ? b.pos : trackY + 4,
      w: vertical ? trackW - 8 : b.len, h: vertical ? b.len : trackH - 8,
      className: `dl-blk-live${liveSeg.isRecovery ? ' is-recovery' : ''}`,
      accentToken: liveSeg.accentToken,
      ariaLabel: `${liveSeg.isPaused ? 'Paused' : 'Active'} focus: ${headline} (${liveSeg.elapsedMin}m)`,
      blockId: '', interactive: false, resizable: false, posture: liveSeg.posture, labelText: headline, edgeWeight: 6
    }));
  }
}

function appendDaylinePointAndNowMarkers(
  svg: SVGSVGElement,
  g: DaylineSvgGeom,
  s: ReadonlyWorkspaceState,
  dateKey: IsoDateKey,
  nowMin: number,
  showNow: boolean,
  proj: DayProjection,
  liveSeg: LiveFocusTimelineSegment | null
): void {
  const { density, vertical, trackX, trackY, trackW, trackH, toPos } = g;
  const pointClickable = density !== 'inspector';
  let lastPointLblY = -Infinity;
  for (const pt of getDaylinePointMarkers(s, dateKey, proj)) {
    const pos = toPos(pt.timeMin);
    const clk = formatLogicalClock(pt.timeMin, pt.timeMin >= 1440);
    const tip = `${clk} · ${pt.evt.title}${pt.goalName ? ` · ${pt.goalName}` : ''}`;
    const markerG = svgEl('g', {
      class: 'dl-point-marker',
      role: pointClickable ? 'button' : 'img',
      tabindex: pointClickable ? '0' : null,
      'data-accent': pt.accentToken || 'slate',
      'data-dl-point-id': pointClickable ? pt.evt.id : null,
      'aria-label': tip
    }, svgEl('title', null, tip));
    if (vertical) {
      const yStr = pos.toFixed(1);
      const cx = trackX;
      const ptNodes: SVGElement[] = [svgEl('line', { x1: cx.toFixed(1), y1: yStr, x2: (trackX + trackW).toFixed(1), y2: yStr, class: 'dl-point-pin' })];
      if (pointClickable) ptNodes.push(svgEl('rect', { x: (cx - 7).toFixed(1), y: (pos - 7).toFixed(1), width: '14', height: '14', rx: '3', class: 'dl-point-hit' }));
      ptNodes.push(svgEl('polygon', { points: `${cx},${(pos - 4).toFixed(1)} ${(cx + 4).toFixed(1)},${yStr} ${cx},${(pos + 4).toFixed(1)} ${(cx - 4).toFixed(1)},${yStr}`, class: 'dl-point-diamond' }));
      markerG.append(...ptNodes);
      const lbl = truncateSvgLabel(`${clk} ${pt.evt.title}`, trackW - 22);
      if (lbl) {
        let lblY = pos - 3;
        if (lblY < trackY + 10 || (lblY - lastPointLblY) < 12) lblY = pos + 10;
        if ((lblY - lastPointLblY) < 11) lblY = Math.min(trackY + trackH - 2, lastPointLblY + 11);
        lastPointLblY = lblY;
        markerG.append(svgEl('text', { x: (trackX + 8).toFixed(1), y: lblY.toFixed(1), class: 'dl-point-lbl' }, lbl));
      }
    } else {
      const xStr = pos.toFixed(1);
      const cy = trackY;
      const ptNodes: SVGElement[] = [svgEl('line', { x1: xStr, y1: cy.toFixed(1), x2: xStr, y2: (trackY + trackH).toFixed(1), class: 'dl-point-pin' })];
      if (pointClickable) ptNodes.push(svgEl('rect', { x: (pos - 7).toFixed(1), y: (cy - 7).toFixed(1), width: '14', height: '14', rx: '3', class: 'dl-point-hit' }));
      ptNodes.push(svgEl('polygon', { points: `${xStr},${(cy - 4).toFixed(1)} ${(pos + 4).toFixed(1)},${cy} ${xStr},${(cy + 4).toFixed(1)} ${(pos - 4).toFixed(1)},${cy}`, class: 'dl-point-diamond' }));
      markerG.append(...ptNodes);
    }
    svg.append(markerG);
  }

  if (!showNow) return;
  const nowPos = toPos(nowMin);
  const liveActive = (liveSeg && !liveSeg.isPaused) ? liveSeg : null;
  const dotAttrs = {
    r: 3,
    'data-accent': liveActive ? (liveActive.accentToken || 'sage') : null,
    class: `dl-now-dot${liveActive ? ' is-live' : ''}${liveActive && liveActive.isRecovery ? ' is-recovery' : ''}`
  };
  if (vertical) {
    svg.append(svgEl('line', { x1: trackX - 4, y1: nowPos.toFixed(1), x2: trackX + trackW + 3, y2: nowPos.toFixed(1), class: 'dl-now-line' }));
    svg.append(svgEl('circle', { cx: trackX - 4, cy: nowPos.toFixed(1), ...dotAttrs }));
  } else {
    svg.append(svgEl('line', { x1: nowPos.toFixed(1), y1: trackY - 3, x2: nowPos.toFixed(1), y2: trackY + trackH + 3, class: 'dl-now-line' }));
    svg.append(svgEl('circle', { cx: nowPos.toFixed(1), cy: trackY - 3, ...dotAttrs }));
  }
}

export function renderDaylineSvg(opts: RenderDaylineSvgOptions = {}): SVGSVGElement {
  const s = opts.stateRef || state;
  const dateKey = isValidIsoDate(opts.dateKey) ? opts.dateKey : activeDateKey;
  const density: 'ribbon' | 'studio' | 'inspector' | 'week' =
    (opts.density === 'studio' || opts.density === 'inspector' || opts.density === 'week') ? opts.density : 'ribbon';
  const interactive = opts.interactive !== false && density !== 'inspector';
  const selectedId = opts.selectedId || null;
  const todayKey = opts.todayKey || activeDateKey;
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  const nowMs = (typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs)) ? opts.nowMs : Date.now();
  const nowMin = (typeof opts.nowMin === 'number' && Number.isFinite(opts.nowMin)) ? opts.nowMin : getNowLocalMin(nowMs, cut);
  const showNow = dateKey === todayKey;

  const proj = opts.projection || getDayProjection(s, dateKey);
  const liveSeg = opts.liveSeg !== undefined ? opts.liveSeg : (showNow ? getLiveFocusTimelineSegment(dateKey, nowMs) : null);
  const spillover = opts.spillover !== undefined ? opts.spillover : getCrossMidnightSpillover(s, dateKey);
  const win = opts.win || computeEffectiveDayWindow(s, dateKey, proj, liveSeg, spillover, showNow ? nowMin : null);
  const g = buildDaylineSvgGeom(win, density);

  const svg = svgEl('svg', {
    viewBox: `0 0 ${g.width} ${g.height}`,
    class: `dl-svg${g.vertical ? ' dl-svg-studio' : (g.isWeek ? ` dl-svg-week${g.spanClass}` : (density === 'inspector' ? ' dl-svg-inspector' : g.spanClass))}`,
    role: 'group',
    'aria-label': `Dayline timeline for ${dateKey}`,
    'data-dl-date': dateKey,
    'data-dl-win-start': String(win.startMin),
    'data-dl-win-end': String(win.endMin),
    'data-dl-track-x': String(g.trackX),
    'data-dl-track-w': String(g.trackW),
    'data-dl-track-y': String(g.trackY),
    'data-dl-track-h': String(g.trackH)
  });

  const hatchId = `dl-hatch-${++daylineHatchSeq}`;
  const eventSpans = Array.isArray(opts.eventSpans) ? opts.eventSpans : getDaylineEventSpans(s, dateKey, proj);
  if (eventSpans.length > 0) appendDaylineHatchDef(svg, hatchId);
  const tide = opts.energyTide !== undefined ? opts.energyTide : computeEnergyTide(s, todayKey);

  appendDaylineGridAndTide(svg, g, win, tide, showNow, nowMin, interactive);
  appendDaylineTerrainAndPockets(svg, g, s, dateKey, todayKey, cut, nowMin, showNow, proj, win, eventSpans, hatchId, liveSeg, spillover, opts.pockets, interactive);
  appendDaylineBlocksLayer(svg, g, s, dateKey, todayKey, cut, nowMin, proj, liveSeg, spillover, selectedId, interactive);
  appendDaylinePointAndNowMarkers(svg, g, s, dateKey, nowMin, showNow, proj, liveSeg);
  return svg;
}

function buildDaylineUnscheduledStrip(
  unscheduledBlocks: readonly ReadonlyBeadFocusBlock[],
  selectedId: BlockId | null = null,
  readOnly = false
): HTMLElement[] | null {
  const items = (unscheduledBlocks || []).filter((b) => b && b.state === 'bead' && !isBlockLiveActive(b.id));
  if (items.length === 0) return null;
  const groups: HTMLElement[] = [];
  for (const bucketKey of BLOCK_BUCKETS) {
    const bucketItems = items.filter((b) => (b.bucket || 'anytime') === bucketKey);
    if (bucketItems.length === 0) continue;
    groups.push(el('div', { className: 'dl-unsched-group' },
      el('span', { className: 'dl-unsched-lbl' }, getBucketLabel(bucketKey)),
      ...bucketItems.map((blk) => {
        const labels = resolveBlockLabels(blk);
        const headline = blk.intent || labels.domainName;
        const isSel = selectedId === blk.id;
        return el('button', {
          type: 'button',
          className: 'dl-bead-pill' + (isSel ? ' is-selected' : ''),
          disabled: readOnly && !isSel,
          dataset: { accent: labels.accentToken, dlBeadId: blk.id },
          'aria-pressed': String(isSel),
          title: `Unscheduled (${getBucketLabel(bucketKey)}) · ${blk.plannedMin}m · ${labels.goalName} — tap to inspect, double-tap to load`
        },
          el('span', { className: 'dl-bead-ring', 'aria-hidden': 'true' }, '○'),
          el('span', { className: 'dl-bead-name' }, headline),
          el('span', { className: 'dl-bead-dur mono' }, `${blk.plannedMin}m`)
        );
      })
    ));
  }
  return groups.length > 0 ? groups : null;
}

function buildDaylinePassedStrip(
  passedBlocks: readonly DeepReadonly<AnchoredFocusBlock>[],
  readOnly = false
): HTMLElement[] | null {
  const first = passedBlocks?.[0];
  if (!first) return null;
  const labels = resolveBlockLabels(first);
  const headline = first.intent || labels.domainName;
  const extra = passedBlocks.length > 1 ? ` (+${passedBlocks.length - 1} more)` : '';
  return [
    el('span', { className: 'min-w-0 flex-1' },
      el('span', { className: 'dl-passed-label' }, `${formatPlannedStartLabel(first.plannedStartMin)} ${headline}`),
      ` · earlier planned${extra}`
    ),
    el('div', { className: 'row gap-xs' },
      btnEl('btn-sage-soft dl-action-btn', 'Shift forward', { disabled: readOnly, dataset: { dlShiftId: first.id }, title: 'Move this planned sketch to the next 5-minute mark' }),
      btnEl('btn-ghost dl-action-btn', 'Remove', { disabled: readOnly, dataset: { dlDelPlanId: first.id }, title: 'Remove this unstarted sketch' })
    )
  ];
}

function buildDaylineSelectionCard(
  accent: AccentToken,
  title: string,
  meta: string,
  closeAriaLabel: string,
  body: DomChild
): HTMLDivElement {
  return el('div', { dataset: { accent }, className: 'col gap-xs' },
    el('div', { className: 'dl-action-head' },
      el('div', { className: 'min-w-0 flex-1' },
        el('p', { className: 'dl-action-title', title }, title),
        el('span', { className: 'dl-action-meta mono' }, meta)
      ),
      btnEl('btn-link', 'Done', { dataset: { dlSelClose: '1' }, 'aria-label': closeAriaLabel })
    ),
    body
  );
}

function buildDaylineSelectionBar(
  proj: DayProjection,
  dateKey: IsoDateKey,
  todayKey: IsoDateKey,
  nowMin: number,
  readOnly = false
): HTMLElement | null {
  const selId = focusUi.daylineSelectedId;
  if (!selId) return null;
  const inscribedIdx = proj.inscribedBlocks.findIndex((b) => b.id === selId);
  if (inscribedIdx >= 0) {
    const blk = proj.inscribedBlocks[inscribedIdx];
    if (!blk) return null;
    const labels = resolveBlockLabels(blk);
    const headline = blk.intent || labels.domainName;
    const rowKey = `${dateKey}:${blk.id}`;
    const armed = focusUi.confirmDeleteSessionKey === rowKey;
    return buildDaylineSelectionCard(
      labels.accentToken,
      headline,
      `${formatTimeFromTs(blk.startAt || blk.endAt)} · ${blk.actualMin}m · ${labels.goalName} · ${labels.domainName}${isValidRating(blk.rating) ? ` · ${blk.rating}/5` : ''}`,
      'Close block details',
      el('div', { className: 'between-wrap gap-xs' },
        el('div', { className: 'rating-pills row gap-xs', role: 'group', 'aria-label': `Rate ${headline} session 1 to 5` },
          ...buildRatingPills(blk.rating, 'pickSessionRating', { sessionIdx: String(inscribedIdx) }, readOnly)
        ),
        btnEl(armed ? 'btn-terra-soft dl-action-btn' : 'btn-ghost dl-action-btn', armed ? 'Remove?' : 'Remove', {
          disabled: readOnly,
          dataset: { delSessionIdx: String(inscribedIdx), delSessionKey: rowKey },
          'aria-label': armed ? `Confirm remove ${blk.actualMin}m ${headline} session` : `Remove ${blk.actualMin}m ${headline} session`
        })
      )
    );
  }
  const restBlk = (proj.restBlocks || []).find((b) => b.id === selId);
  if (restBlk) {
    const restTitle = restBlk.intent || 'Screen-free rest';
    return buildDaylineSelectionCard(
      'sage',
      restTitle,
      `Screen-free rest · ${formatTimeFromTs(restBlk.startAt || restBlk.endAt)} · ${restBlk.actualMin}m`,
      'Close rest details',
      el('div', { className: 'dl-action-btns' },
        btnEl('btn-ghost dl-action-btn', 'Remove Rest', { disabled: readOnly, dataset: { dlDelRestId: restBlk.id } })
      )
    );
  }
  const planBlk = proj.plannedBlocks.find((b) => b.id === selId && (b.state === 'anchored' || b.state === 'bead') && !isBlockLiveActive(b.id));
  if (!planBlk) return null;
  const labels = resolveBlockLabels(planBlk);
  const headline = planBlk.intent || labels.domainName;
  const isBead = planBlk.state === 'bead';
  const passed = !isBead && isPlannedSketchPassed(planBlk, dateKey, todayKey, nowMin);
  const plannedMeta = planBlk.state === 'bead'
    ? `Unscheduled · ${getBucketLabel(planBlk.bucket)} · ${planBlk.plannedMin}m · ${labels.goalName} · ${labels.domainName}`
    : `Planned ${formatPlannedStartLabel(planBlk.plannedStartMin)} · ${planBlk.plannedMin}m · ${labels.goalName} · ${labels.domainName}${passed ? ' · earlier' : ''}`;
  return buildDaylineSelectionCard(
    labels.accentToken,
    headline,
    plannedMeta,
    'Close planned block details',
    el('div', { className: 'dl-action-btns' },
      btnEl('btn-sage dl-action-btn', 'Load in Focus', { disabled: readOnly, dataset: { dlLoadId: planBlk.id }, title: 'Load this planned block into the Focus stage' }),
      isBead && btnEl('btn-sage-soft dl-action-btn', 'Pin to time', { disabled: readOnly, dataset: { dlPinId: planBlk.id }, title: 'Pin this unscheduled item onto the timeline' }),
      passed && btnEl('btn-sage-soft dl-action-btn', 'Shift forward', { disabled: readOnly, dataset: { dlShiftId: planBlk.id }, title: 'Move forward to the next 5-minute mark' }),
      !isBead && btnEl('btn-ghost dl-action-btn', '−15m', { disabled: readOnly, dataset: { dlNudgeId: planBlk.id, dlNudgeDelta: '-15' }, title: 'Shift 15 minutes earlier' }),
      !isBead && btnEl('btn-ghost dl-action-btn', '+15m', { disabled: readOnly, dataset: { dlNudgeId: planBlk.id, dlNudgeDelta: '15' }, title: 'Shift 15 minutes later' }),
      btnEl('btn-ghost dl-action-btn', 'Edit', { disabled: readOnly, dataset: { dlEditPlanId: planBlk.id } }),
      btnEl('btn-ghost dl-action-btn', 'Remove', { disabled: readOnly, dataset: { dlDelPlanId: planBlk.id } })
    )
  );
}

export function syncBlockComposerFields(
  ids: BlockComposerFieldIds,
  isBead: boolean,
  draftBucket: BlockBucket,
  readOnly: boolean
): { startIn: HTMLInputElement; durIn: HTMLInputElement; intIn: HTMLInputElement } {
  const btnAnc = byButton(ids.pinnedBtnId);
  const btnBead = byButton(ids.beadBtnId);
  btnAnc.classList.toggle('is-active', !isBead);
  btnAnc.setAttribute('aria-pressed', String(!isBead));
  btnAnc.disabled = readOnly;
  btnBead.classList.toggle('is-active', isBead);
  btnBead.setAttribute('aria-pressed', String(isBead));
  btnBead.disabled = readOnly;
  byId(ids.startFieldId).hidden = isBead;
  byId(ids.bucketFieldId).hidden = !isBead;
  const bucketSel = bySelect(ids.bucketSelId);
  bucketSel.disabled = readOnly;
  bucketSel.value = isOneOf(BLOCK_BUCKETS, draftBucket) ? draftBucket : 'anytime';
  const startIn = byInput(ids.startInputId);
  const durIn = byInput(ids.durInputId);
  const intIn = byInput(ids.intentInputId);
  startIn.readOnly = durIn.readOnly = intIn.readOnly = readOnly;
  return { startIn, durIn, intIn };
}

export function renderDaylineComposer(): void {
  const comp = byId('dayline-composer');
  const planBtn = byId('btn-dayline-plan');
  const open = Boolean(focusUi.daylineComposerOpen) && focusUi.daylineMode === 'stream';
  comp.hidden = !open;
  planBtn.setAttribute('aria-expanded', String(open));
  planBtn.classList.toggle('is-on', open);
  if (!open) return;

  const isEdit = Boolean(focusUi.daylineEditId);
  const readOnly = storage.getMode() === 'readonly';
  const isBead = focusUi.daylineDraftKind === 'bead';
  byId('dl-composer-title').textContent = isEdit ? 'Edit Planned Block' : (isBead ? 'Add Unscheduled Item' : 'Sketch Planned Block');
  const saveBtn = byButton('btn-dl-composer-save');
  saveBtn.textContent = isEdit ? 'Save Changes' : (isBead ? 'Add Unscheduled' : 'Add Planned Block');
  saveBtn.disabled = readOnly;

  const { startIn, durIn } = syncBlockComposerFields({
    pinnedBtnId: 'btn-dl-kind-pinned',
    beadBtnId: 'btn-dl-kind-bead',
    startFieldId: 'dl-start-field',
    bucketFieldId: 'dl-bucket-field',
    bucketSelId: 'dl-bucket-select',
    startInputId: 'dl-start-time',
    durInputId: 'dl-duration-min',
    intentInputId: 'dl-intent-input'
  }, isBead, focusUi.daylineDraftBucket, readOnly);

  const g = getActiveGoal();
  const d = getActiveDomain();
  if (!startIn.value) {
    startIn.value = formatMinAsClock(getDefaultSketchStartMin());
  }
  syncDurPresetChips('dl-dur-presets', 'dl-dur-preset', durIn.value, readOnly);
  byId('dl-composer-context').textContent = isEdit ? 'Adjust time, duration, or intent' : `Will use ${g.name} · ${d.name}`;
}

export function syncDaylineRibbonScroll(
  scrollEl: HTMLElement | null | undefined,
  stateEl: HTMLElement | null | undefined,
  centerKey: string,
  win: DaylineWindow,
  nowMin: number,
  centerOnNow = true,
  prevScrollLeft = 0
): void {
  if (!scrollEl || !stateEl) return;
  const sameKey = getData(stateEl, 'dlCenteredKey') === centerKey;
  if (sameKey && prevScrollLeft > 0) {
    if (scrollEl.scrollLeft !== prevScrollLeft) scrollEl.scrollLeft = prevScrollLeft;
    return;
  }
  const laidOut = scrollEl.scrollWidth > 0 && scrollEl.clientWidth > 0;
  if (sameKey && getData(stateEl, 'dlCenteredAligned') === '1') return;
  setData(stateEl, 'dlCenteredKey', centerKey);
  setData(stateEl, 'dlCenteredAligned', laidOut ? '1' : '0');
  if (centerOnNow && scrollEl.scrollWidth > scrollEl.clientWidth && win.endMin > win.startMin) {
    const ratio = Math.max(0, Math.min(1, (nowMin - win.startMin) / (win.endMin - win.startMin)));
    scrollEl.scrollLeft = Math.max(0, Math.round(ratio * scrollEl.scrollWidth - scrollEl.clientWidth / 2));
  } else {
    scrollEl.scrollLeft = 0;
  }
}

export function renderTodayDayline(
  projOverride: DayProjection | null = null,
  opts: RenderTodayDaylineOptions = {}
): void {
  const proj = projOverride || getDayProjection(state, activeDateKey);
  const isStream = focusUi.daylineMode === 'stream';
  const readOnly = storage.getMode() === 'readonly';
  const pulseOnly = Boolean(opts?.pulseOnly);
  const wakeNonInput = Boolean(opts?.wakeNonInput);
  setActiveTab('btn-dayline-stream', isStream);
  setActiveTab('btn-dayline-list', !isStream);
  byId('dayline-stream-panel').hidden = !isStream;
  byId('session-log-list').hidden = isStream;
  const planBtn = byButton('btn-dayline-plan');
  planBtn.hidden = !isStream;
  planBtn.disabled = readOnly;
  if (!isStream) return;

  const ctx = buildDaylineRenderContext(activeDateKey, proj, state);
  let anyDeferred = false;
  const deferSection = (node: Node | null): boolean => {
    const d = pulseOnly && shouldDeferDomRefresh(node, wakeNonInput);
    if (d) anyDeferred = true;
    return d;
  };
  const ribbonHost = byId('dayline-ribbon-host');
  if (!deferSection(ribbonHost)) {
    const centerKey = `${activeDateKey}|${ctx.win.startMin}|${ctx.win.endMin}`;
    const prevLeft = getData(ribbonHost, 'dlCenteredKey') === centerKey ? ribbonHost.scrollLeft : 0;
    ribbonHost.replaceChildren(renderDaylineSvg({
      stateRef: state, dateKey: activeDateKey, projection: proj, density: 'ribbon',
      interactive: !readOnly, selectedId: focusUi.daylineSelectedId, ...ctx
    }));
    syncDaylineRibbonScroll(ribbonHost, ribbonHost, centerKey, ctx.win, ctx.nowMin, true, prevLeft);
  }
  const footParts: string[] = [];
  if (proj.inscribedBlocks.length > 0) footParts.push(`${proj.inscribedBlocks.length} done`);
  if (proj.plannedBlocks.length > 0) footParts.push(`${proj.plannedBlocks.length} planned`);
  byId('dayline-window-note').textContent = readOnly
    ? (footParts.length > 0 ? `${footParts.join(' · ')} · read-only` : 'Read-only')
    : (footParts.length > 0 ? `${footParts.join(' · ')} · tap hour to plan` : 'Tap an hour to plan');
  const winBtn = byIdOrNull('btn-dayline-window');
  if (winBtn) winBtn.textContent = formatDayWindowSpan(ctx.win.startMin, ctx.win.endMin);
  const legBtn = byIdOrNull('btn-dayline-legend');
  const legDrawer = byIdOrNull('dayline-legend-drawer');
  const legOpen = Boolean(focusUi.daylineLegendOpen);
  if (legBtn) { legBtn.setAttribute('aria-expanded', String(legOpen)); legBtn.classList.toggle('is-on', legOpen); }
  if (legDrawer) legDrawer.hidden = !legOpen;

  const unschedEl = byId('dayline-unscheduled-strip');
  if (!deferSection(unschedEl)) {
    const unschedContent = buildDaylineUnscheduledStrip(proj.unscheduledBlocks, focusUi.daylineSelectedId, readOnly);
    unschedEl.hidden = !unschedContent;
    if (unschedContent) unschedEl.replaceChildren(...unschedContent);
  }
  const passedEl = byId('dayline-passed-strip');
  if (!deferSection(passedEl)) {
    const passed = sortPlannedBlocks(proj.plannedBlocks).filter((b): b is DeepReadonly<AnchoredFocusBlock> => b.state === 'anchored' && isPlannedSketchPassed(b, activeDateKey, ctx.todayKey, ctx.nowMin));
    const passedContent = buildDaylinePassedStrip(passed, readOnly);
    passedEl.hidden = !passedContent;
    if (passedContent) passedEl.replaceChildren(...passedContent);
  }
  const selBar = byId('dayline-selection-bar');
  if (!deferSection(selBar)) {
    const selNode = buildDaylineSelectionBar(proj, activeDateKey, ctx.todayKey, ctx.nowMin, readOnly);
    const effectiveSelId = selNode ? focusUi.daylineSelectedId : null;
    selBar.hidden = !selNode;
    if (selNode) {
      const selBlk = proj.inscribedBlocks.find((b) => b.id === effectiveSelId)
        || proj.plannedBlocks.find((b) => b.id === effectiveSelId)
        || (proj.restBlocks || []).find((b) => b.id === effectiveSelId);
      selBar.setAttribute('data-accent', selBlk && selBlk.kind === 'focus' ? resolveBlockLabels(selBlk).accentToken : 'sage');
      selBar.replaceChildren(selNode);
    }
  }
  if (!deferSection(byId('dayline-composer'))) renderDaylineComposer();
  if (!anyDeferred) lastDaylinePulseKey = buildDaylinePulseKey(ctx.nowMs);
}

export function buildDaylinePulseKey(nowMs = Date.now()): string {
  const t = getTimer();
  return `${activeDateKey}|${Math.floor(nowMs / 60000)}|${t.status}|${t.phase}|${t.activeBlockId || ''}|${state.workspace.activeDomainId || ''}|${state.local.posture}|${state.local.intentText}`;
}

export function renderDaylinePulse(force = false, opts: RenderDaylinePulseOptions = {}): void {
  if (daylineDragActive) return;
  const nowMs = Date.now();
  const nextKey = buildDaylinePulseKey(nowMs);
  const wakeNonInput = Boolean(opts?.wakeNonInput);
  if (shellUi.activeView === 'focus') {
    if (focusUi.daylineMode === 'stream') {
      if (!force && nextKey === lastDaylinePulseKey) return;
      renderTodayDayline(null, { pulseOnly: !force, wakeNonInput });
      return;
    }
    if (focusUi.daylineMode === 'list' && focusListPulseHandler) {
      if (!force && shouldDeferDomRefresh(byId('session-log-list'), wakeNonInput)) return;
      if (!force && nextKey === lastDaylinePulseKey) return;
      const hasPinnedPlan = (state.days[activeDateKey]?.blocks || []).some((b) => b && b.state === 'anchored');
      if (force || hasPinnedPlan) focusListPulseHandler();
      else markDaylinePulseRendered(nowMs);
    }
    return;
  }
  if (shellUi.activeView === 'plan' && planPulseHandler) {
    planPulseHandler(force, nextKey, lastPlanPulseKey, wakeNonInput);
  }
}

function buildPlannedListRow(
  rowClass: string,
  accent: AccentToken,
  marker: DomChild,
  headline: string,
  metaNodes: readonly DomChild[],
  isLive: boolean,
  actionNodes: readonly DomChild[]
): HTMLDivElement {
  return el('div', { className: rowClass, dataset: { accent } },
    el('div', { className: 'log-left min-w-0 flex-1' },
      el('div', { className: 'row gap-xs' },
        marker,
        el('p', { className: 'log-task', title: headline }, headline)
      ),
      el('div', { className: 'log-meta row-wrap' }, ...metaNodes)
    ),
    isLive
      ? el('span', { className: 'tag-pill tag-domain' }, 'Active in Focus')
      : el('div', { className: 'row gap-xs' }, ...actionNodes)
  );
}

export function buildListPlannedRows(
  plannedBlocks: readonly ReadonlyPlannedFocusBlock[],
  todayKey: IsoDateKey,
  nowMin: number,
  readOnly = false
): HTMLElement[] {
  const beads = getUnscheduledBeads({ blocks: plannedBlocks });
  const sorted = sortPlannedBlocks(plannedBlocks).filter((b): b is DeepReadonly<AnchoredFocusBlock> => b.state === 'anchored');
  const rows: HTMLElement[] = [];
  if (beads.length > 0) {
    rows.push(el('span', { className: 'dl-list-section-lbl' }, `Unscheduled (${beads.length})`));
    for (const blk of beads) {
      const labels = resolveBlockLabels(blk);
      const headline = blk.intent || labels.domainName;
      rows.push(buildPlannedListRow(
        'dl-list-planned-row is-unscheduled between-wrap gap-xs',
        labels.accentToken,
        el('span', { className: 'dl-bead-ring', 'aria-hidden': 'true' }, '○'),
        headline,
        [el('span', null, getBucketLabel(blk.bucket)), el('span', { className: 'mono' }, `${blk.plannedMin}m`), el('span', null, labels.goalName)],
        isBlockLiveActive(blk.id),
        [
          btnEl('btn-sage-soft dl-action-btn', 'Load', { disabled: readOnly, dataset: { dlLoadId: blk.id } }),
          btnEl('btn-ghost dl-action-btn', 'Pin', { disabled: readOnly, dataset: { dlPinId: blk.id } }),
          btnEl('btn-ghost dl-action-btn', 'Remove', { disabled: readOnly, dataset: { dlDelPlanId: blk.id }, 'aria-label': `Remove unscheduled ${headline} item` })
        ]
      ));
    }
  }
  if (sorted.length === 0) return rows;
  rows.push(el('span', { className: 'dl-list-section-lbl' }, `Planned (${sorted.length})`));
  for (const blk of sorted) {
    const labels = resolveBlockLabels(blk);
    const headline = blk.intent || labels.domainName;
    const passed = isPlannedSketchPassed(blk, activeDateKey, todayKey, nowMin);
    const startLabel = formatPlannedStartLabel(blk.plannedStartMin);
    rows.push(buildPlannedListRow(
      'dl-list-planned-row between-wrap gap-xs' + (passed ? ' is-passed' : ''),
      labels.accentToken,
      el('span', { className: 'dl-accent-dot', 'aria-hidden': 'true' }),
      headline,
      [startLabel && el('span', { className: 'mono' }, startLabel), el('span', { className: 'mono' }, `${blk.plannedMin}m`), el('span', null, labels.goalName), passed && el('span', { className: 'muted' }, 'earlier')],
      isBlockLiveActive(blk.id),
      [
        btnEl('btn-sage-soft dl-action-btn', 'Load', { disabled: readOnly, dataset: { dlLoadId: blk.id } }),
        passed && btnEl('btn-ghost dl-action-btn', 'Shift forward', { disabled: readOnly, dataset: { dlShiftId: blk.id } }),
        btnEl('btn-ghost dl-action-btn', 'Remove', { disabled: readOnly, dataset: { dlDelPlanId: blk.id }, 'aria-label': `Remove planned ${headline} sketch` })
      ]
    ));
  }
  return rows;
}
