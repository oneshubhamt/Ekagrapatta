/* =========================================================================
 * 5A-2. REUSABLE INTERACTIVE DAYLINE ENGINE (PURE SVG, ZERO INLINE STYLE)
 * ========================================================================= */
let lastDaylinePulseKey = '';
let daylineDragActive = false;
let daylineHatchSeq = 0;

function getNowLocalMin(nowMs = Date.now(), cutoffMin = 0) {
  const dt = new Date(nowMs);
  const civilMin = dt.getHours() * 60 + dt.getMinutes() + dt.getSeconds() / 60;
  const cut = sanitizeDayCutoff(cutoffMin);
  return (cut > 0 && civilMin < cut) ? (civilMin + 1440) : civilMin;
}

function getDefaultSketchStartMin(cutoffMin = state?.dayCutoffMin, nowMs = Date.now()) {
  const cut = sanitizeDayCutoff(cutoffMin);
  const maxL = 1440 + cut - 5;
  const rounded = Math.ceil(getNowLocalMin(nowMs, cut) / 15) * 15;
  return fromLogicalDayMin(Math.min(maxL, rounded));
}

function formatPlannedStartLabel(plannedStartMin, cutoffMin = state?.dayCutoffMin) {
  const cut = sanitizeDayCutoff(cutoffMin);
  const logical = toLogicalDayMin(plannedStartMin, cut);
  return formatLogicalClock(logical, logical >= 1440);
}

function isPlannedSketchPassed(blk, dateKey, todayKey, nowMin, cutoffMin = state?.dayCutoffMin) {
  if (!blk || blk.state !== 'anchored' || !Number.isInteger(blk.plannedStartMin)) return false;
  if (dateKey !== todayKey) return false;
  if (isBlockLiveActive(blk.id)) return false;
  return toLogicalDayMin(blk.plannedStartMin, cutoffMin) < Math.floor(nowMin);
}

function sortPlannedBlocks(blocks, cutoffMin = state?.dayCutoffMin) {
  const cut = sanitizeDayCutoff(cutoffMin);
  return [...(blocks || [])].sort((a, b) => {
    const am = Number.isInteger(a.plannedStartMin) ? toLogicalDayMin(a.plannedStartMin, cut) : 1900;
    const bm = Number.isInteger(b.plannedStartMin) ? toLogicalDayMin(b.plannedStartMin, cut) : 1900;
    if (am !== bm) return am - bm;
    return String(a.id).localeCompare(String(b.id));
  });
}

function truncateSvgLabel(text, maxPx) {
  const clean = String(text || '').trim();
  if (!clean || maxPx < 28) return '';
  const maxChars = Math.max(3, Math.floor(maxPx / 6.6));
  return clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
}

function appendDaylineHatchDef(svg, hatchId) {
  const pat = svgEl('pattern', {
    id: hatchId, width: 8, height: 8,
    patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)'
  },
    svgEl('rect', { x: 0, y: 0, width: 8, height: 8, class: 'dl-hatch-bg' }),
    svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 8, class: 'dl-hatch-line' })
  );
  svg.append(svgEl('defs', null, pat));
}

function buildDaylineRenderContext(dateKey, proj, s = state, nowMs = Date.now()) {
  const todayKey = activeDateKey;
  const cut = sanitizeDayCutoff(s?.dayCutoffMin);
  const nowMin = getNowLocalMin(nowMs, cut);
  const isToday = dateKey === todayKey;
  const liveSeg = isToday ? getLiveFocusTimelineSegment(dateKey, nowMs) : null;
  const spillover = getCrossMidnightSpillover(s, dateKey);
  const win = computeEffectiveDayWindow(s, dateKey, proj, liveSeg, spillover, isToday ? nowMin : null);
  return { todayKey, nowMs, nowMin, isToday, liveSeg, spillover, win };
}

function syncDurPresetChips(hostId, attrName, curMin, readOnly = false) {
  const host = byId(hostId);
  if (!host) return;
  const val = clampInt(curMin, 5, 180, 25);
  host.querySelectorAll(`[data-${attrName}]`).forEach((btn) => {
    const num = Number(btn.getAttribute(`data-${attrName}`));
    const act = num === val;
    btn.classList.toggle('is-active', act);
    btn.setAttribute('aria-pressed', String(act));
    btn.disabled = Boolean(readOnly);
  });
}

function buildDaylineSvgBlock(opts) {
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

function renderDaylineSvg(opts = {}) {
  const s = opts.stateRef || state;
  const dateKey = parseIsoDate(opts.dateKey) ? opts.dateKey : activeDateKey;
  const density = (opts.density === 'studio' || opts.density === 'inspector') ? opts.density : 'ribbon';
  const vertical = density === 'studio';
  const interactive = opts.interactive !== false && density !== 'inspector';
  const selectedId = opts.selectedId || null;
  const todayKey = opts.todayKey || activeDateKey;
  const cut = sanitizeDayCutoff(s?.dayCutoffMin);
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const nowMin = Number.isFinite(opts.nowMin) ? opts.nowMin : getNowLocalMin(nowMs, cut);
  const showNow = dateKey === todayKey;

  const proj = opts.projection || getDayProjection(s, dateKey);
  const liveSeg = opts.liveSeg !== undefined ? opts.liveSeg : (showNow ? getLiveFocusTimelineSegment(dateKey, nowMs) : null);
  const spillover = opts.spillover !== undefined ? opts.spillover : getCrossMidnightSpillover(s, dateKey);
  const win = opts.win || computeEffectiveDayWindow(s, dateKey, proj, liveSeg, spillover, showNow ? nowMin : null);
  const spanMin = Math.max(60, win.endMin - win.startMin);
  const firstHr = Math.floor(win.startMin / 60);
  const lastHr = Math.ceil(win.endMin / 60);
  const totalHrs = Math.max(1, lastHr - firstHr);
  const hasMidnightSeam = win.startMin < 1440 && win.endMin > 1440;

  let width = 680;
  let spanClass = '';
  if (vertical) {
    width = 420;
  } else if (density === 'ribbon' && totalHrs > 20) {
    width = 960;
    spanClass = ' dl-svg-span-24';
  } else if (density === 'ribbon' && totalHrs > 17) {
    width = 800;
    spanClass = ' dl-svg-span-20';
  }
  const height = vertical ? Math.max(420, Math.round((spanMin / 60) * 38)) : (density === 'inspector' ? 68 : 82);
  const padStart = vertical ? 44 : 18;
  const padEnd = vertical ? 14 : 18;
  const trackX = vertical ? 48 : padStart;
  const trackY = vertical ? 14 : 24;
  const trackW = vertical ? (width - 60) : (width - padStart - padEnd);
  const trackH = vertical ? (height - 28) : (density === 'inspector' ? 32 : 42);
  const toPos = (min) => {
    const ratio = Math.max(0, Math.min(1, (min - win.startMin) / spanMin));
    return vertical ? (trackY + ratio * trackH) : (trackX + ratio * trackW);
  };
  const pxPerMin = (vertical ? trackH : trackW) / spanMin;
  const trackStart = vertical ? trackY : trackX;
  const trackLimit = vertical ? (trackY + trackH) : (trackX + trackW);
  const clampSpan = (rawStart, rawLen, minLen) => {
    const len = Math.min(trackLimit - trackStart, Math.max(minLen, rawLen));
    const pos = Math.max(trackStart, Math.min(trackLimit - len, rawStart));
    return { pos, len };
  };

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: `dl-svg${vertical ? ' dl-svg-studio' : (density === 'inspector' ? ' dl-svg-inspector' : spanClass)}`,
    role: 'group',
    'aria-label': `Dayline timeline for ${dateKey}`,
    'data-dl-date': dateKey,
    'data-dl-win-start': String(win.startMin),
    'data-dl-win-end': String(win.endMin),
    'data-dl-track-x': String(trackX),
    'data-dl-track-w': String(trackW),
    'data-dl-track-y': String(trackY),
    'data-dl-track-h': String(trackH)
  });

  const hatchId = `dl-hatch-${++daylineHatchSeq}`;
  const eventSpans = getDaylineEventSpans(s, dateKey, proj);
  if (eventSpans.length > 0) appendDaylineHatchDef(svg, hatchId);
  svg.append(svgEl('rect', { x: trackX, y: trackY, width: trackW, height: trackH, rx: 6, class: 'dl-track-bg' }));

  const lblStep = vertical ? 1 : 2;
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
      if (major) svg.append(svgEl('text', { x: 6, y: (pos + 4).toFixed(1), class: 'dl-hour-lbl' }, hrLbl));
      if (isMidnightSeam) svg.append(svgEl('text', { x: (trackX + trackW - 4).toFixed(1), y: (pos - 3).toFixed(1), 'text-anchor': 'end', class: 'dl-midnight-tag' }, '00:00 · +1'));
    } else {
      svg.append(svgEl('line', {
        x1: pos.toFixed(1), y1: trackY, x2: pos.toFixed(1), y2: trackY + trackH,
        class: isMidnightSeam ? 'dl-midnight-line' : `dl-hour-line${major ? ' dl-hour-line-major' : ''}`
      }));
      if (major) {
        svg.append(svgEl('text', {
          x: pos.toFixed(1), y: 16,
          'text-anchor': hr === firstHr ? 'start' : (hr === lastHr ? 'end' : 'middle'),
          class: 'dl-hour-lbl'
        }, hrLbl));
      }
      if (isMidnightSeam && lastHr > 25) svg.append(svgEl('text', { x: (pos + 3).toFixed(1), y: (trackY + 11).toFixed(1), class: 'dl-midnight-tag' }, '+1d'));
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

  for (const span of eventSpans) {
    const b = clampSpan(toPos(span.startMin), (span.endMin - span.startMin) * pxPerMin, 6);
    svg.append(svgEl('rect', {
      x: (vertical ? trackX + 2 : b.pos).toFixed(1), y: (vertical ? b.pos : trackY + 2).toFixed(1),
      width: (vertical ? trackW - 4 : b.len).toFixed(1), height: (vertical ? b.len : trackH - 4).toFixed(1),
      rx: 3, fill: `url(#${hatchId})`, class: 'dl-terrain-rect'
    }, svgEl('title', null, `${span.evt.title} (${formatLogicalClock(span.startMin, span.startMin >= 1440)}–${formatLogicalClock(span.endMin, span.endMin > 1440)})`)));
  }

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

  for (const blk of sortPlannedBlocks(proj.plannedBlocks, cut)) {
    if (blk.state !== 'anchored' || !Number.isInteger(blk.plannedStartMin)) continue;
    if (liveSeg && liveSeg.blockId === blk.id) continue;
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (!iv) continue;
    const labels = resolveBlockLabels(blk, s);
    const passed = isPlannedSketchPassed(blk, dateKey, todayKey, nowMin, cut);
    const headline = blk.intent || labels.domainName;
    const b = clampSpan(toPos(iv.startMin), (iv.endMin - iv.startMin) * pxPerMin, vertical ? 18 : 12);
    svg.append(buildDaylineSvgBlock({
      vertical, x: vertical ? trackX + 4 : b.pos, y: vertical ? b.pos : trackY + 5,
      w: vertical ? trackW - 8 : b.len, h: vertical ? b.len : trackH - 10,
      className: 'dl-blk-planned' + (passed ? ' dl-blk-passed' : '') + (selectedId === blk.id ? ' is-selected' : ''),
      accentToken: labels.accentToken,
      ariaLabel: `Planned ${blk.plannedMin}m at ${formatPlannedStartLabel(blk.plannedStartMin, cut)}: ${labels.goalName} · ${headline}${passed ? ' (earlier)' : ''}`,
      blockId: blk.id, interactive, resizable: interactive, posture: blk.posture, labelText: headline
    }));
  }

  for (const blk of proj.inscribedBlocks) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (!iv) continue;
    const labels = resolveBlockLabels(blk, s);
    const headline = blk.intent || labels.domainName;
    const b = clampSpan(toPos(iv.startMin), (iv.endMin - iv.startMin) * pxPerMin, vertical ? 18 : 8);
    const ratingBit = isValidRating(blk.rating) ? ` · ${blk.rating}/5` : '';
    svg.append(buildDaylineSvgBlock({
      vertical, x: vertical ? trackX + 4 : b.pos, y: vertical ? b.pos : trackY + 4,
      w: vertical ? trackW - 8 : b.len, h: vertical ? b.len : trackH - 8,
      className: 'dl-blk-inscribed' + (isValidRating(blk.rating) && blk.rating >= 4 ? ' is-high-rated' : '') + (selectedId === blk.id ? ' is-selected' : ''),
      accentToken: labels.accentToken,
      ariaLabel: `Completed ${blk.actualMin}m at ${formatTimeFromTs(blk.startAt || blk.endAt)}: ${labels.goalName} · ${headline}${ratingBit}`,
      blockId: blk.id, interactive, resizable: false, posture: blk.posture, labelText: headline
    }));
  }

  if (liveSeg) {
    const b = clampSpan(toPos(liveSeg.startMin), (liveSeg.endMin - liveSeg.startMin) * pxPerMin, vertical ? 18 : 10);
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

  if (showNow) {
    const nowPos = toPos(nowMin);
    const dotLive = Boolean(liveSeg && !liveSeg.isPaused);
    const dotAttrs = {
      r: 3.5,
      'data-accent': dotLive ? (liveSeg.accentToken || 'sage') : null,
      class: `dl-now-dot${dotLive ? ' is-live' : ''}${dotLive && liveSeg.isRecovery ? ' is-recovery' : ''}`
    };
    if (vertical) {
      svg.append(svgEl('line', { x1: trackX - 3, y1: nowPos.toFixed(1), x2: trackX + trackW + 3, y2: nowPos.toFixed(1), class: 'dl-now-line' }));
      svg.append(svgEl('circle', { cx: trackX - 3, cy: nowPos.toFixed(1), ...dotAttrs }));
    } else {
      svg.append(svgEl('line', { x1: nowPos.toFixed(1), y1: trackY - 3, x2: nowPos.toFixed(1), y2: trackY + trackH + 3, class: 'dl-now-line' }));
      svg.append(svgEl('circle', { cx: nowPos.toFixed(1), cy: trackY - 3, ...dotAttrs }));
    }
  }
  return svg;
}

function buildDaylinePassedStrip(passedBlocks, readOnly = false) {
  if (!passedBlocks || passedBlocks.length === 0) return null;
  const first = passedBlocks[0];
  const labels = resolveBlockLabels(first);
  const headline = first.intent || labels.domainName;
  const extra = passedBlocks.length > 1 ? ` (+${passedBlocks.length - 1} more)` : '';
  return [
    el('span', { className: 'min-w-0 flex-1' },
      el('span', { className: 'dl-passed-label' }, `${formatPlannedStartLabel(first.plannedStartMin)} ${headline}`),
      ` · earlier planned${extra}`
    ),
    el('div', { className: 'row gap-xs' },
      el('button', { type: 'button', className: 'btn-sage-soft dl-action-btn', disabled: readOnly, dataset: { dlShiftId: first.id }, title: 'Move this planned sketch to the next 5-minute mark' }, 'Shift forward'),
      el('button', { type: 'button', className: 'btn-ghost dl-action-btn', disabled: readOnly, dataset: { dlDelPlanId: first.id }, title: 'Remove this unstarted sketch' }, 'Remove')
    )
  ];
}

function buildDaylineSelectionBar(proj, dateKey, todayKey, nowMin, readOnly = false) {
  const selId = focusUi.daylineSelectedId;
  if (!selId) return null;
  const inscribedIdx = proj.inscribedBlocks.findIndex((b) => b.id === selId);
  if (inscribedIdx >= 0) {
    const blk = proj.inscribedBlocks[inscribedIdx];
    const labels = resolveBlockLabels(blk);
    const headline = blk.intent || labels.domainName;
    const rowKey = `${dateKey}:${blk.id}`;
    const armed = focusUi.confirmDeleteSessionKey === rowKey;
    return el('div', { dataset: { accent: labels.accentToken }, className: 'col gap-xs' },
      el('div', { className: 'dl-action-head' },
        el('div', { className: 'min-w-0 flex-1' },
          el('p', { className: 'dl-action-title', title: headline }, headline),
          el('span', { className: 'dl-action-meta mono' }, `${formatTimeFromTs(blk.startAt || blk.endAt)} · ${blk.actualMin}m · ${labels.goalName} · ${labels.domainName}${isValidRating(blk.rating) ? ` · ${blk.rating}/5` : ''}`)
        ),
        el('button', { type: 'button', className: 'btn-link', dataset: { dlSelClose: '1' }, 'aria-label': 'Close block details' }, 'Done')
      ),
      el('div', { className: 'between-wrap gap-xs' },
        el('div', { className: 'rating-pills row gap-xs', role: 'group', 'aria-label': `Rate ${headline} session 1 to 5` },
          ...buildRatingPills(blk.rating, 'pickSessionRating', { sessionIdx: String(inscribedIdx) }, readOnly)
        ),
        el('button', {
          type: 'button', className: armed ? 'btn-terra-soft dl-action-btn' : 'btn-ghost dl-action-btn',
          disabled: readOnly,
          dataset: { delSessionIdx: String(inscribedIdx), delSessionKey: rowKey },
          'aria-label': armed ? `Confirm remove ${blk.actualMin}m ${headline} session` : `Remove ${blk.actualMin}m ${headline} session`
        }, armed ? 'Remove?' : 'Remove')
      )
    );
  }
  const planBlk = proj.plannedBlocks.find((b) => b.id === selId && b.state === 'anchored' && !isBlockLiveActive(b.id));
  if (!planBlk) return null;
  const labels = resolveBlockLabels(planBlk);
  const headline = planBlk.intent || labels.domainName;
  const passed = isPlannedSketchPassed(planBlk, dateKey, todayKey, nowMin);
  return el('div', { dataset: { accent: labels.accentToken }, className: 'col gap-xs' },
    el('div', { className: 'dl-action-head' },
      el('div', { className: 'min-w-0 flex-1' },
        el('p', { className: 'dl-action-title', title: headline }, headline),
        el('span', { className: 'dl-action-meta mono' }, `Planned ${formatPlannedStartLabel(planBlk.plannedStartMin)} · ${planBlk.plannedMin}m · ${labels.goalName} · ${labels.domainName}${passed ? ' · earlier' : ''}`)
      ),
      el('button', { type: 'button', className: 'btn-link', dataset: { dlSelClose: '1' }, 'aria-label': 'Close planned block details' }, 'Done')
    ),
    el('div', { className: 'dl-action-btns' },
      el('button', { type: 'button', className: 'btn-sage dl-action-btn', disabled: readOnly, dataset: { dlLoadId: planBlk.id }, title: 'Load this planned block into the Focus stage' }, 'Load in Focus'),
      passed && el('button', { type: 'button', className: 'btn-sage-soft dl-action-btn', disabled: readOnly, dataset: { dlShiftId: planBlk.id }, title: 'Move forward to the next 5-minute mark' }, 'Shift forward'),
      el('button', { type: 'button', className: 'btn-ghost dl-action-btn', disabled: readOnly, dataset: { dlNudgeId: planBlk.id, dlNudgeDelta: '-15' }, title: 'Shift 15 minutes earlier' }, '−15m'),
      el('button', { type: 'button', className: 'btn-ghost dl-action-btn', disabled: readOnly, dataset: { dlNudgeId: planBlk.id, dlNudgeDelta: '15' }, title: 'Shift 15 minutes later' }, '+15m'),
      el('button', { type: 'button', className: 'btn-ghost dl-action-btn', disabled: readOnly, dataset: { dlEditPlanId: planBlk.id } }, 'Edit'),
      el('button', { type: 'button', className: 'btn-ghost dl-action-btn', disabled: readOnly, dataset: { dlDelPlanId: planBlk.id } }, 'Remove')
    )
  );
}

function renderDaylineComposer() {
  const comp = byId('dayline-composer');
  const planBtn = byId('btn-dayline-plan');
  const open = Boolean(focusUi.daylineComposerOpen) && focusUi.daylineMode === 'stream';
  comp.hidden = !open;
  planBtn.setAttribute('aria-expanded', String(open));
  planBtn.classList.toggle('is-on', open);
  if (!open) return;

  const isEdit = Boolean(focusUi.daylineEditId);
  const readOnly = storage.getMode() === 'readonly';
  byId('dl-composer-title').textContent = isEdit ? 'Edit Planned Block' : 'Sketch Planned Block';
  byId('btn-dl-composer-save').textContent = isEdit ? 'Save Changes' : 'Add Planned Block';
  byId('btn-dl-composer-save').disabled = readOnly;

  const startIn = byId('dl-start-time');
  const durIn = byId('dl-duration-min');
  const intIn = byId('dl-intent-input');
  startIn.readOnly = durIn.readOnly = intIn.readOnly = readOnly;

  const g = getActiveGoal();
  const d = getActiveDomain();
  if (focusUi.daylineDraftStartMin !== null) {
    startIn.value = formatMinAsClock(focusUi.daylineDraftStartMin);
    focusUi.daylineDraftStartMin = null;
  } else if (!startIn.value) {
    startIn.value = formatMinAsClock(getDefaultSketchStartMin());
  }
  if (focusUi.daylineDraftMin !== null) {
    durIn.value = String(focusUi.daylineDraftMin);
    focusUi.daylineDraftMin = null;
  }
  syncDurPresetChips('dl-dur-presets', 'dl-dur-preset', durIn.value, readOnly);
  byId('dl-composer-context').textContent = isEdit ? 'Adjust time, duration, or intent' : `Will use ${g.name} · ${d.name}`;
}

function renderTodayDayline(projOverride = null) {
  const proj = projOverride || getDayProjection(state, activeDateKey);
  const isStream = focusUi.daylineMode === 'stream';
  const readOnly = storage.getMode() === 'readonly';

  setActiveTab('btn-dayline-stream', isStream);
  setActiveTab('btn-dayline-list', !isStream);
  byId('dayline-stream-panel').hidden = !isStream;
  byId('session-log-list').hidden = isStream;
  const planBtn = byId('btn-dayline-plan');
  planBtn.hidden = !isStream;
  planBtn.disabled = readOnly;
  if (!isStream) return;

  const ctx = buildDaylineRenderContext(activeDateKey, proj, state);
  const ribbonHost = byId('dayline-ribbon-host');
  ribbonHost.replaceChildren(renderDaylineSvg({
    stateRef: state, dateKey: activeDateKey, projection: proj, density: 'ribbon',
    interactive: !readOnly, selectedId: focusUi.daylineSelectedId, ...ctx
  }));
  const centerKey = `${activeDateKey}|${ctx.win.startMin}|${ctx.win.endMin}`;
  if (ribbonHost.dataset.dlCenteredKey !== centerKey) {
    ribbonHost.dataset.dlCenteredKey = centerKey;
    if (ribbonHost.scrollWidth > ribbonHost.clientWidth && ctx.win.endMin > ctx.win.startMin) {
      const ratio = Math.max(0, Math.min(1, (ctx.nowMin - ctx.win.startMin) / (ctx.win.endMin - ctx.win.startMin)));
      ribbonHost.scrollLeft = Math.max(0, Math.round(ratio * ribbonHost.scrollWidth - ribbonHost.clientWidth / 2));
    } else {
      ribbonHost.scrollLeft = 0;
    }
  }
  byId('dayline-window-note').textContent = `${formatDayWindowSpan(ctx.win.startMin, ctx.win.endMin)} · ${readOnly ? 'read-only' : 'tap hour to plan'}`;

  const passed = sortPlannedBlocks(proj.plannedBlocks).filter((b) => isPlannedSketchPassed(b, activeDateKey, ctx.todayKey, ctx.nowMin));
  const passedEl = byId('dayline-passed-strip');
  const passedContent = buildDaylinePassedStrip(passed, readOnly);
  passedEl.hidden = !passedContent;
  if (passedContent) passedEl.replaceChildren(...passedContent);

  const selBar = byId('dayline-selection-bar');
  const selNode = buildDaylineSelectionBar(proj, activeDateKey, ctx.todayKey, ctx.nowMin, readOnly);
  if (!selNode && focusUi.daylineSelectedId) focusUi.daylineSelectedId = null;
  selBar.hidden = !selNode;
  if (selNode) {
    const selBlk = proj.inscribedBlocks.find((b) => b.id === focusUi.daylineSelectedId)
      || proj.plannedBlocks.find((b) => b.id === focusUi.daylineSelectedId);
    selBar.setAttribute('data-accent', selBlk ? resolveBlockLabels(selBlk).accentToken : 'sage');
    selBar.replaceChildren(selNode);
  }
  renderDaylineComposer();
  lastDaylinePulseKey = `${activeDateKey}|${Math.floor(ctx.nowMs / 60000)}|${timer.status}|${timer.phase}|${timer.activeBlockId || ''}|${state.activeDomainId}|${state.intentText}`;
}

function renderDaylinePulse(force = false) {
  if (daylineDragActive || shellUi.activeView !== 'focus' || focusUi.daylineMode !== 'stream') return;
  if (!force) {
    const card = byId('today-dayline-card');
    if (card && document.activeElement && card.contains?.(document.activeElement)) return;
  }
  const nowMs = Date.now();
  const nextKey = `${activeDateKey}|${Math.floor(nowMs / 60000)}|${timer.status}|${timer.phase}|${timer.activeBlockId || ''}|${state.activeDomainId}|${state.intentText}`;
  if (!force && nextKey === lastDaylinePulseKey) return;
  renderTodayDayline();
}

function buildListPlannedRows(plannedBlocks, todayKey, nowMin, readOnly = false) {
  const sorted = sortPlannedBlocks(plannedBlocks).filter((b) => b.state === 'anchored');
  if (sorted.length === 0) return [];
  const rows = [el('span', { className: 'dl-list-section-lbl' }, `Planned (${sorted.length})`)];
  for (const blk of sorted) {
    const labels = resolveBlockLabels(blk);
    const headline = blk.intent || labels.domainName;
    const isLive = isBlockLiveActive(blk.id);
    const passed = isPlannedSketchPassed(blk, activeDateKey, todayKey, nowMin);
    rows.push(el('div', {
      className: 'dl-list-planned-row between-wrap gap-xs' + (passed ? ' is-passed' : ''),
      dataset: { accent: labels.accentToken }
    },
      el('div', { className: 'log-left min-w-0 flex-1' },
        el('div', { className: 'row gap-xs' },
          el('span', { className: 'dl-accent-dot', 'aria-hidden': 'true' }),
          el('p', { className: 'log-task', title: headline }, headline)
        ),
        el('div', { className: 'log-meta row-wrap' },
          Number.isInteger(blk.plannedStartMin) && el('span', { className: 'mono' }, formatPlannedStartLabel(blk.plannedStartMin)),
          el('span', { className: 'mono' }, `${blk.plannedMin}m`),
          el('span', null, labels.goalName),
          passed && el('span', { className: 'muted' }, 'earlier')
        )
      ),
      isLive
        ? el('span', { className: 'tag-pill tag-domain' }, 'Active in Focus')
        : el('div', { className: 'row gap-xs' },
            el('button', { type: 'button', className: 'btn-sage-soft dl-action-btn', disabled: readOnly, dataset: { dlLoadId: blk.id } }, 'Load'),
            passed && el('button', { type: 'button', className: 'btn-ghost dl-action-btn', disabled: readOnly, dataset: { dlShiftId: blk.id } }, 'Shift forward'),
            el('button', { type: 'button', className: 'btn-ghost dl-action-btn', disabled: readOnly, dataset: { dlDelPlanId: blk.id }, 'aria-label': `Remove planned ${headline} sketch` }, 'Remove')
          )
    ));
  }
  return rows;
}
