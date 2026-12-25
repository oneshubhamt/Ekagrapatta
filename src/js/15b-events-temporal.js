/* =========================================================================
 * 8B. TEMPORAL EVENTS (DAYLINE DRAG/RESIZE, PLAN CALENDAR & INSIGHTS)
 * ========================================================================= */
function wireInsightsEvents() {
  // Workspace 3-Tab View Switcher (Plan | Focus | Insights, Focus default; arrow nav owned by global [role="tablist"])
  onClick('nav-tab-plan', () => setWorkspaceView('plan'));
  onClick('nav-tab-focus', () => setWorkspaceView('focus'));
  onClick('nav-tab-insights', () => setWorkspaceView('insights'));
  onClick('insights-live-pill', () => setWorkspaceView('focus'));
  onClick('plan-live-pill', () => setWorkspaceView('focus'));

  onClick('ins-range-tabs', (ev) => {
    const btn = ev.target.closest('[data-ins-range]');
    if (!btn || btn.dataset.insRange === insightsUi.range) return;
    insightsUi.range = btn.dataset.insRange;
    insightsUi.pinnedRhythmKey = null;
    renderInsightsView();
  });
  const refreshInsightsCard = (cardFn) => {
    if (shellUi.dirtyViews.has('insights')) renderInsightsView();
    else cardFn(computeInsights(state, insightsUi.range, activeDateKey, insightsUi.heatSpan));
  };
  onClick('ins-dom-scope-active', () => {
    if (insightsUi.domainScope === 'active') return;
    insightsUi.domainScope = 'active';
    refreshInsightsCard(renderDomainAllocCard);
  });
  onClick('ins-dom-scope-all', () => {
    if (insightsUi.domainScope === 'all') return;
    insightsUi.domainScope = 'all';
    refreshInsightsCard(renderDomainAllocCard);
  });
  onClick('ins-domain-bars', (ev) => {
    if (ev.target.closest('[data-ins-switch-all]')) {
      insightsUi.domainScope = 'all';
      refreshInsightsCard(renderDomainAllocCard);
    }
  });
  onClick('btn-ins-open-plan', () => {
    const key = byId('btn-ins-open-plan').dataset.openPlanDate || insightsUi.selectedHeatKey || activeDateKey;
    openPlanForDate(key, 'day');
  });
  onClick('ins-reflections-body', (ev) => {
    const jump = ev.target.closest('[data-open-plan-date]');
    if (jump) openPlanForDate(jump.dataset.openPlanDate, 'day');
  });
  onClick('ins-rhy-hour', () => {
    if (insightsUi.rhythmTab === 'hour') return;
    insightsUi.rhythmTab = 'hour';
    insightsUi.pinnedRhythmKey = null;
    refreshInsightsCard(renderRhythmCard);
  });
  onClick('ins-rhy-week', () => {
    if (insightsUi.rhythmTab === 'weekday') return;
    insightsUi.rhythmTab = 'weekday';
    insightsUi.pinnedRhythmKey = null;
    refreshInsightsCard(renderRhythmCard);
  });
  const wireLinearChart = ({ wrapId, readoutId, selector, resolveHit, resolveDefault, onPin }) => {
    const wrap = byId(wrapId);
    const syncBar = (ev, pin = false) => {
      const res = resolveHit(ev.target);
      if (!res) return;
      if (pin) onPin(res.key);
      byId(readoutId).textContent = res.text;
    };
    const restoreReadout = (ev) => {
      if (ev?.type === 'focusout' && ev.relatedTarget && wrap.contains(ev.relatedTarget)) return;
      const txt = resolveDefault();
      if (txt) byId(readoutId).textContent = txt;
    };
    wrap.addEventListener('click', (ev) => {
      const bar = ev.target.closest(selector);
      if (!bar) return;
      const bars = Array.from(wrap.querySelectorAll(selector));
      setRovingFocus(bars, bars.indexOf(bar), false);
      syncBar(ev, true);
    });
    wrap.addEventListener('mouseover', (ev) => syncBar(ev, false));
    wrap.addEventListener('focusin', (ev) => syncBar(ev, false));
    wrap.addEventListener('mouseleave', restoreReadout);
    wrap.addEventListener('focusout', restoreReadout);
    wrap.addEventListener('keydown', (ev) => {
      const item = ev.target.closest(selector);
      if (!item) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        syncBar(ev, true);
        return;
      }
      const items = Array.from(wrap.querySelectorAll(selector));
      const idx = items.indexOf(item);
      if (idx < 0) return;
      let nextIdx = null;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') nextIdx = idx - 1;
      else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') nextIdx = idx + 1;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = items.length - 1;
      if (nextIdx !== null) {
        ev.preventDefault();
        setRovingFocus(items, nextIdx, true);
      }
    });
  };

  const formatBaseReadout = (key) => {
    const d = lastBaselineMap.get(key);
    return d ? formatBaselineDaySummary(d) : null;
  };
  wireLinearChart({
    wrapId: 'ins-baseline-wrap',
    readoutId: 'ins-baseline-readout',
    selector: '[data-base-key]',
    resolveHit: (target) => {
      const bar = target.closest('[data-base-key]');
      if (!bar) return null;
      const text = formatBaseReadout(bar.dataset.baseKey);
      return text ? { key: bar.dataset.baseKey, text } : null;
    },
    resolveDefault: () => (insightsUi.pinnedBaseKey && formatBaseReadout(insightsUi.pinnedBaseKey)) || defaultBaselineReadout,
    onPin: (key) => { insightsUi.pinnedBaseKey = key; }
  });

  wireLinearChart({
    wrapId: 'ins-tod-wrap',
    readoutId: 'ins-tod-readout',
    selector: '[data-tod-idx], [data-wd-key]',
    resolveHit: (target) => {
      const hBar = target.closest('[data-tod-idx]');
      if (hBar) {
        const b = lastHourMap.get(hBar.dataset.todIdx);
        return b ? { key: hBar.dataset.todIdx, text: formatHourBucketReadout(b) } : null;
      }
      const wBar = target.closest('[data-wd-key]');
      if (wBar) {
        const w = lastWeekdayMap.get(wBar.dataset.wdKey);
        return w ? { key: wBar.dataset.wdKey, text: formatWeekdayReadout(w) } : null;
      }
      return null;
    },
    resolveDefault: () => {
      if (insightsUi.pinnedRhythmKey) {
        const b = lastHourMap.get(insightsUi.pinnedRhythmKey);
        const w = lastWeekdayMap.get(insightsUi.pinnedRhythmKey);
        if (insightsUi.rhythmTab === 'hour' && b) return formatHourBucketReadout(b);
        if (insightsUi.rhythmTab === 'weekday' && w) return formatWeekdayReadout(w);
      }
      return defaultRhythmReadout;
    },
    onPin: (key) => { insightsUi.pinnedRhythmKey = key; }
  });

  onClick('ins-heat-30', () => {
    if (insightsUi.heatSpan === 30) return;
    insightsUi.heatSpan = 30;
    refreshInsightsCard(renderHeatmapCard);
  });
  onClick('ins-heat-90', () => {
    if (insightsUi.heatSpan === 90) return;
    insightsUi.heatSpan = 90;
    refreshInsightsCard(renderHeatmapCard);
  });
  const selectHeatCell = (cell) => {
    insightsUi.selectedHeatKey = cell.dataset.heatKey;
    updateHeatmapSelection(insightsUi.selectedHeatKey);
  };
  const restoreHeatReadout = (ev) => {
    if (ev?.type === 'focusout' && ev.relatedTarget && byId('ins-heatmap-wrap').contains(ev.relatedTarget)) return;
    const picked = (insightsUi.selectedHeatKey && lastHeatmapMap.get(insightsUi.selectedHeatKey))
      || lastHeatmapMap.get(activeDateKey);
    if (picked) byId('ins-heat-readout').textContent = formatHeatDaySummary(picked);
  };
  onClick('ins-heatmap-wrap', (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (cell) selectHeatCell(cell);
  });
  byId('ins-heatmap-wrap').addEventListener('keydown', (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (!cell) return;
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      selectHeatCell(cell);
      return;
    }
    const cells = Array.from(byId('ins-heatmap-wrap').querySelectorAll('[data-heat-key]'));
    const idx = cells.indexOf(cell);
    if (idx < 0) return;
    let nextIdx = null;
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
  });
  const previewHeatCell = (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (!cell) return;
    const lbl = cell.getAttribute('aria-label');
    if (lbl) { byId('ins-heat-readout').textContent = lbl; return; }
    const d = lastHeatmapMap.get(cell.dataset.heatKey);
    if (d) byId('ins-heat-readout').textContent = formatHeatDaySummary(d);
  };
  byId('ins-heatmap-wrap').addEventListener('mouseover', previewHeatCell);
  byId('ins-heatmap-wrap').addEventListener('focusin', previewHeatCell);
  byId('ins-heatmap-wrap').addEventListener('mouseleave', restoreHeatReadout);
  byId('ins-heatmap-wrap').addEventListener('focusout', restoreHeatReadout);
  onClick('ins-stale-list', (ev) => {
    const btn = ev.target.closest('[data-ins-focus-domain]');
    if (!btn || !selectDomain(btn.dataset.insFocusDomain)) return;
    setWorkspaceView('focus');
    showToast(`Switched to ${getActiveDomain().name}.`);
  });

}

function bindDaylineDrag({ hostEl, vertical = false, getDateKeyFn, onMoveFn, onResizeFn, getReadoutEl = null }) {
  let dragState = null;

  const readSvgNum = (svg, attr, fallback) => {
    const raw = svg.getAttribute(attr);
    if (raw === null || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };

  const readDragMetrics = (svg) => {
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

  const revertResizeVisuals = (d) => {
    d.bodyRect.setAttribute(vertical ? 'height' : 'width', d.origSize.toFixed(1));
    if (d.handleRect) d.handleRect.setAttribute(vertical ? 'y' : 'x', (d.origCoord + d.origSize - 4).toFixed(1));
    if (!vertical && d.standTick) d.standTick.setAttribute('x', (d.origCoord + d.origSize - 6).toFixed(1));
  };

  hostEl.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || storage.getMode() === 'readonly') return;
    const resizeEl = ev.target.closest('[data-dl-resize-id]');
    const blkEl = ev.target.closest('[data-dl-block-id]');
    const svg = ev.target.closest('svg');
    if (!svg || svg.classList.contains('dl-svg-inspector')) return;
    if (vertical !== svg.classList.contains('dl-svg-studio')) return;
    const id = resizeEl ? resizeEl.getAttribute('data-dl-resize-id') : (blkEl ? blkEl.getAttribute('data-dl-block-id') : '');
    const key = getDateKeyFn(svg);
    if (!id || !key || (key === activeDateKey && isBlockLiveActive(id))) return;
    const blk = (state.days[key]?.blocks || []).find((b) => b.id === id && b.state === 'anchored');
    if (!blk || !Number.isInteger(blk.plannedStartMin)) return;
    const gEl = resizeEl ? resizeEl.closest('[data-dl-block-id]') : blkEl;
    const bodyRect = gEl?.querySelector('.dl-blk-body');
    if (!bodyRect) return;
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
      readoutEl, origReadout: readoutEl ? readoutEl.textContent : '',
      metrics: null, maxEndLimit: 1440, lastReadoutVal: null,
      moved: false, lastVal: resizeEl ? blk.plannedMin : origLogicalStart
    };
  });

  hostEl.addEventListener('pointermove', (ev) => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const deltaPx = (vertical ? ev.clientY : ev.clientX) - dragState.startPos;
    if (!dragState.moved && Math.abs(deltaPx) < 5) return;
    if (!dragState.moved) {
      dragState.moved = true;
      daylineDragActive = true;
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
  });

  const finishDrag = (ev) => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const d = dragState;
    const cancelled = ev.type === 'pointercancel';
    dragState = null;
    daylineDragActive = false;
    d.gEl.classList.remove('is-dragging');
    d.gEl.removeAttribute('transform');
    if (d.readoutEl && d.moved) d.readoutEl.textContent = d.origReadout;
    if (d.moved) {
      let committed = false;
      if (!cancelled) {
        committed = d.kind === 'resize'
          ? Boolean(onResizeFn(d.blockId, d.lastVal, d.dateKey))
          : Boolean(onMoveFn(d.blockId, d.lastVal, d.dateKey));
      }
      if (!committed && d.kind === 'resize') revertResizeVisuals(d);
      hostEl.dataset.suppressClick = '1';
      setTimeout(() => { delete hostEl.dataset.suppressClick; }, 60);
    }
  };
  hostEl.addEventListener('pointerup', finishDrag);
  hostEl.addEventListener('pointercancel', finishDrag);
}

function wireDaylineEvents() {
  onClick('btn-dayline-stream', () => setDaylineMode('stream'));
  onClick('btn-dayline-list', () => setDaylineMode('list'));

  onClick('btn-dayline-plan', () => {
    if (focusUi.daylineComposerOpen) closeDaylineComposer();
    else openDaylineComposer();
  });
  onClick('btn-dl-kind-pinned', () => setDaylineComposerKind('anchored'));
  onClick('btn-dl-kind-bead', () => setDaylineComposerKind('bead'));
  byId('dl-bucket-select').addEventListener('change', (ev) => { focusUi.daylineDraftBucket = ev.target.value; });
  onClick('btn-dl-composer-close', closeDaylineComposer);
  onClick('btn-dl-composer-save', saveDaylineSketch);
  ['dl-start-time', 'dl-duration-min', 'dl-intent-input'].forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveDaylineSketch(); }
    });
  });

  const handlePlanActions = (ev) => {
    const loadBtn = ev.target.closest('[data-dl-load-id]');
    if (loadBtn) { loadPlannedBlockIntoFocus(loadBtn.dataset.dlLoadId); return true; }
    const pinBtn = ev.target.closest('[data-dl-pin-id]');
    if (pinBtn) { pinUnscheduledBlock(getActiveDateKey(), pinBtn.dataset.dlPinId); return true; }
    const delRestBtn = ev.target.closest('[data-dl-del-rest-id]');
    if (delRestBtn) { removeRestBlock(getActiveDateKey(), delRestBtn.dataset.dlDelRestId); return true; }
    const shiftBtn = ev.target.closest('[data-dl-shift-id]');
    if (shiftBtn) { shiftPassedSketchForward(shiftBtn.dataset.dlShiftId); return true; }
    const nudgeBtn = ev.target.closest('[data-dl-nudge-id]');
    if (nudgeBtn) { nudgePlannedBlock(nudgeBtn.dataset.dlNudgeId, Number(nudgeBtn.dataset.dlNudgeDelta)); return true; }
    const editBtn = ev.target.closest('[data-dl-edit-plan-id]');
    if (editBtn) { openDaylineComposer(null, editBtn.dataset.dlEditPlanId); return true; }
    const delBtn = ev.target.closest('[data-dl-del-plan-id]');
    if (delBtn) { removePlannedBlock(delBtn.dataset.dlDelPlanId); return true; }
    return false;
  };

  const handleSelectionBarClick = (ev) => {
    if (handlePlanActions(ev)) return;
    if (ev.target.closest('[data-dl-sel-close]')) {
      focusUi.daylineSelectedId = null;
      focusUi.confirmDeleteSessionKey = null;
      renderTodayDayline();
      return;
    }
    const pickBtn = ev.target.closest('[data-pick-session-rating]');
    if (pickBtn) {
      const idx = Number(pickBtn.dataset.sessionIdx);
      const val = Number(pickBtn.dataset.pickSessionRating);
      if (Number.isInteger(idx) && idx >= 0) setSessionRating(idx, val);
      return;
    }
    const delSessBtn = ev.target.closest('[data-del-session-idx]');
    if (delSessBtn) {
      const idx = Number(delSessBtn.dataset.delSessionIdx);
      if (Number.isInteger(idx) && idx >= 0) handleSessionDeleteClick(idx, delSessBtn.dataset.delSessionKey || '');
    }
  };

  let lastBeadTapId = '';
  let lastBeadTapAt = 0;
  onClick('dayline-unscheduled-strip', (ev) => {
    const pill = ev.target.closest('[data-dl-bead-id]');
    if (!pill) return;
    const id = pill.dataset.dlBeadId;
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
    focusUi.confirmDeleteSessionKey = null;
    focusUi.daylineSelectedId = focusUi.daylineSelectedId === id ? null : id;
    focusUi.daylineComposerOpen = false;
    focusUi.daylineEditId = null;
    renderTodayDayline();
  });
  onClick('btn-dayline-window', () => openSettingsModal('prefs', '#settings-day-start'));
  onClick('btn-dayline-open-plan', () => openPlanForDate(getActiveDateKey(), 'day'));
  onClick('btn-dayline-legend', () => {
    focusUi.daylineLegendOpen = !focusUi.daylineLegendOpen;
    renderTodayDayline();
  });
  onClick('dayline-passed-strip', handlePlanActions);
  onClick('dayline-selection-bar', handleSelectionBarClick);
  onClick('session-log-list', handlePlanActions);

  const ribbonHost = byId('dayline-ribbon-host');
  bindDaylineDrag({
    hostEl: ribbonHost, vertical: false, getDateKeyFn: getActiveDateKey,
    onMoveFn: movePlannedBlock, onResizeFn: resizePlannedBlock,
    getReadoutEl: () => byId('dayline-window-note')
  });
  onClick('dl-dur-presets', (ev) => {
    const chip = ev.target.closest('[data-dl-dur-preset]');
    if (!chip || chip.disabled) return;
    byId('dl-duration-min').value = chip.dataset.dlDurPreset;
    syncDurPresetChips('dl-dur-presets', 'dl-dur-preset', chip.dataset.dlDurPreset, storage.getMode() === 'readonly');
  });
  byId('dl-duration-min').addEventListener('input', (ev) => {
    syncDurPresetChips('dl-dur-presets', 'dl-dur-preset', ev.target.value, storage.getMode() === 'readonly');
  });
  let lastRibbonTapId = '';
  let lastRibbonTapAt = 0;

  const activateRibbonTarget = (target, allowDoubleTap = false) => {
    const ptEl = target.closest('[data-dl-point-id]');
    if (ptEl) {
      const id = ptEl.getAttribute('data-dl-point-id');
      if (id) inspectDaylinePointMarker(id, false);
      return;
    }
    const blkEl = target.closest('[data-dl-block-id]');
    if (blkEl) {
      const id = blkEl.getAttribute('data-dl-block-id');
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
      focusUi.confirmDeleteSessionKey = null;
      focusUi.daylineSelectedId = focusUi.daylineSelectedId === id ? null : id;
      focusUi.daylineComposerOpen = false;
      focusUi.daylineEditId = null;
      renderTodayDayline();
      return;
    }
    const pocketEl = target.closest('[data-dl-pocket-start]');
    if (pocketEl) {
      const pStart = Number(pocketEl.getAttribute('data-dl-pocket-start'));
      const pEnd = Number(pocketEl.getAttribute('data-dl-pocket-end'));
      if (Number.isFinite(pStart) && Number.isFinite(pEnd)) fillOpenPocketWithBlocks(getActiveDateKey(), pStart, pEnd);
      return;
    }
    const slotEl = target.closest('[data-dl-slot-min]');
    if (slotEl) {
      const startMin = Number(slotEl.getAttribute('data-dl-slot-min'));
      if (Number.isInteger(startMin)) openDaylineComposer(startMin);
    }
  };

  onClick('dayline-ribbon-host', (ev) => {
    if (ribbonHost.dataset.suppressClick === '1') return;
    activateRibbonTarget(ev.target, true);
  });
  ribbonHost.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    if (!ev.target.closest('[data-dl-point-id]') && !ev.target.closest('[data-dl-block-id]') && !ev.target.closest('[data-dl-slot-min]') && !ev.target.closest('[data-dl-pocket-start]')) return;
    ev.preventDefault();
    ev.stopPropagation();
    activateRibbonTarget(ev.target);
  });

  byId('today-dayline-card').addEventListener('focusout', () => {
    setTimeout(() => renderDaylinePulse(false), 0);
  });
}

let planHeadlineDirtyKey = null;
function syncPlanHeadlineCommitted() {
  if (!planHeadlineDirtyKey) return;
  const dirtyKey = planHeadlineDirtyKey;
  planHeadlineDirtyKey = null;
  const foot = byId('plan-sheet-foot');
  const inp = foot?.querySelector?.('[data-plan-headline-date]');
  const st = foot?.querySelector?.('[data-plan-headline-status]');
  if (st && inp && inp.dataset.planHeadlineDate === dirtyKey) {
    st.textContent = String(inp.value || '').trim() ? 'Saved' : '';
  }
}

function wirePlanEvents() {
  const openRhythmSeasonsInSettings = () => openSettingsModal('prefs', '#btn-toggle-settings-seasons');
  onClick('btn-plan-month', () => setPlanMode('month'));
  onClick('btn-plan-week', () => setPlanMode('week'));
  onClick('btn-plan-horizon-toggle', () => togglePlanHorizon());
  onClick('btn-plan-tools', () => togglePlanTools());
  onClick('btn-plan-tools-season', openRhythmSeasonsInSettings);
  onClick('btn-plan-horizon-season', openRhythmSeasonsInSettings);
  for (const id of ['plan-month-view', 'plan-week-view']) {
    byId(id).addEventListener('animationend', (ev) => {
      if (ev.target === ev.currentTarget) ev.currentTarget.classList.remove('is-plan-expand', 'is-plan-collapse');
    });
  }
  onClick('btn-plan-prev', () => shiftPlanPeriod(-1));
  onClick('btn-plan-today', jumpPlanToday);
  onClick('btn-plan-next', () => shiftPlanPeriod(1));
  onClick('plan-stamp-bar', (ev) => {
    const btn = ev.target.closest('[data-plan-stamp-pick]');
    if (btn) setPlanStampMode(btn.dataset.planStampPick);
  });
  onClick('plan-horizon-span-bar', (ev) => {
    const btn = ev.target.closest('[data-hz-months]');
    if (btn) setPlanHorizonMonths(Number(btn.dataset.hzMonths));
  });
  onClick('btn-plan-ics-import', () => { if (ensureWritable()) byId('input-plan-ics-file').click(); });
  byId('input-plan-ics-file').addEventListener('change', (ev) => {
    importPlanIcsFile(ev.target.files?.[0]);
    ev.target.value = '';
  });
  onClick('btn-plan-ics-export', exportPlanIcs);
  onClick('plan-ics-feeds', (ev) => {
    const chip = ev.target.closest('[data-plan-remove-feed]');
    if (chip && chip.dataset.planRemoveFeed) removeIcsFeed(chip.dataset.planRemoveFeed);
  });

  const activateHorizonTarget = (target) => {
    const goalEl = target.closest('[data-hz-open-goal]');
    if (goalEl) {
      const gid = goalEl.getAttribute('data-hz-open-goal');
      if (gid) openGoalManager(false, gid);
      return true;
    }
    if (target.closest('[data-hz-open-seasons]')) {
      openRhythmSeasonsInSettings();
      return true;
    }
    const dtEl = target.closest('[data-hz-open-date]');
    if (dtEl) {
      selectPlanDate(dtEl.getAttribute('data-hz-open-date'), false);
      return true;
    }
    const moEl = target.closest('[data-hz-open-month]');
    if (moEl) {
      const rawIso = moEl.getAttribute('data-hz-open-month');
      const targetIso = rawIso && rawIso.slice(0, 7) === activeDateKey.slice(0, 7) ? activeDateKey : rawIso;
      if (planUi.mode === 'week') {
        resetPlanTransientUi();
        planUi.selectedDateKey = targetIso;
        setPlanMode('month');
      } else {
        selectPlanDate(targetIso, false);
      }
      return true;
    }
    return false;
  };
  onClick('plan-horizon-host', (ev) => { activateHorizonTarget(ev.target); });
  byId('plan-horizon-host').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    if (!ev.target.closest('[data-hz-open-goal]') && !ev.target.closest('[data-hz-open-seasons]') && !ev.target.closest('[data-hz-open-month]') && !ev.target.closest('[data-hz-open-date]')) return;
    ev.preventDefault();
    activateHorizonTarget(ev.target);
  });

  onClick('plan-studio-window', () => openSettingsModal('prefs', '#settings-day-start'));
  onClick('btn-plan-studio-earlier', () => expandPlanStudioWindow('earlier'));
  onClick('btn-plan-studio-later', () => expandPlanStudioWindow('later'));
  onClick('plan-month-grid', (ev) => {
    const cell = ev.target.closest('[data-plan-select-date]');
    if (!cell) return;
    const dk = cell.dataset.planSelectDate;
    if (planUi.stampMode) setDateDayMode(dk, planUi.stampMode);
    else selectPlanDate(dk, false);
  });

  const weekLedgerEl = byId('plan-week-ledger');
  let weekScrollRafId = null;
  let lastWeekScrollLeft = -1;
  const applyWeekScrollSync = () => {
    weekScrollRafId = null;
    const targetLeft = lastWeekScrollLeft;
    if (targetLeft < 0) return;
    weekLedgerEl.querySelectorAll('.dl-svg-scroll').forEach((node) => {
      if (node.scrollLeft !== targetLeft) node.scrollLeft = targetLeft;
    });
  };
  weekLedgerEl.addEventListener('scroll', (ev) => {
    const scroller = ev.target;
    if (!scroller?.classList?.contains('dl-svg-scroll')) return;
    if (weekLedgerEl.dataset.weekScrollReset === '1') {
      delete weekLedgerEl.dataset.weekScrollReset;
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
  }, true);

  bindDaylineDrag({
    hostEl: weekLedgerEl, vertical: false,
    getDateKeyFn: (svg) => svg?.getAttribute('data-dl-date') || getPlanSelectedKey(),
    onMoveFn: (id, val, dk) => movePlanDateBlock(dk, id, val),
    onResizeFn: (id, val, dk) => resizePlanDateBlock(dk, id, val),
    getReadoutEl: (svg) => svg?.closest?.('.plan-week-row')?.querySelector?.('[data-plan-week-sub]') || null
  });
  const activateWeekTarget = (target) => {
    const openBtn = target.closest('[data-plan-open-studio]');
    if (openBtn) {
      if (planUi.stampMode) setDateDayMode(openBtn.dataset.planOpenStudio, planUi.stampMode);
      else selectPlanDate(openBtn.dataset.planOpenStudio, false);
      return true;
    }
    const rowEl = target.closest('[data-plan-week-date]');
    const rowDate = rowEl?.dataset.planWeekDate;
    if (!rowDate) return false;
    const ptEl = target.closest('[data-dl-point-id]');
    if (ptEl) {
      const id = ptEl.getAttribute('data-dl-point-id');
      if (id) {
        if (storage.getMode() !== 'readonly') {
          selectPlanDate(rowDate, false);
          openCalendarEventEditor(id, rowDate);
        } else {
          inspectDaylinePointMarker(id, false);
        }
      }
      return true;
    }
    const pocket = target.closest('[data-dl-pocket-start]');
    if (pocket) {
      const pStart = Number(pocket.getAttribute('data-dl-pocket-start'));
      const pEnd = Number(pocket.getAttribute('data-dl-pocket-end'));
      if (Number.isFinite(pStart) && Number.isFinite(pEnd)) fillOpenPocketWithBlocks(rowDate, pStart, pEnd);
      return true;
    }
    const slot = target.closest('[data-dl-slot-min]');
    if (slot) {
      const startMin = Number(slot.getAttribute('data-dl-slot-min'));
      if (Number.isInteger(startMin)) selectPlanDate(rowDate, false, { sketchStartMin: startMin });
      return true;
    }
    const blk = target.closest('[data-dl-block-id]');
    if (blk) {
      const id = blk.getAttribute('data-dl-block-id');
      if (id) selectPlanDate(rowDate, false, { selectedBlockId: id });
      return true;
    }
    return false;
  };
  onClick('plan-week-ledger', (ev) => {
    if (weekLedgerEl.dataset.suppressClick === '1') return;
    activateWeekTarget(ev.target);
  });
  weekLedgerEl.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    if (!ev.target.closest('[data-dl-point-id]') && !ev.target.closest('[data-dl-slot-min]') && !ev.target.closest('[data-dl-block-id]') && !ev.target.closest('[data-dl-pocket-start]')) return;
    ev.preventDefault();
    ev.stopPropagation();
    activateWeekTarget(ev.target);
  });

  const activatePlanTimelineTarget = (target) => {
    const ptEl = target.closest('[data-dl-point-id]');
    if (ptEl) {
      const id = ptEl.getAttribute('data-dl-point-id');
      if (id) inspectDaylinePointMarker(id, true, getPlanSelectedKey());
      return true;
    }
    const pocket = target.closest('[data-dl-pocket-start]');
    if (pocket) {
      const pStart = Number(pocket.getAttribute('data-dl-pocket-start'));
      const pEnd = Number(pocket.getAttribute('data-dl-pocket-end'));
      if (Number.isFinite(pStart) && Number.isFinite(pEnd)) fillOpenPocketWithBlocks(getPlanSelectedKey(), pStart, pEnd);
      return true;
    }
    const slot = target.closest('[data-dl-slot-min]');
    if (slot) {
      const startMin = Number(slot.getAttribute('data-dl-slot-min'));
      if (Number.isInteger(startMin)) {
        planUi.selectedBlockId = null;
        openPlanSketchEditor(startMin, getPlanSelectedKey());
      }
      return true;
    }
    const blk = target.closest('[data-dl-block-id]');
    if (blk) {
      const id = blk.getAttribute('data-dl-block-id');
      if (!id) return false;
      const closedEditor = planUi.eventFormOpen || planUi.sketchFormOpen;
      resetPlanEventFormState();
      planUi.sketchFormOpen = false;
      planUi.editingBlockId = null;
      planUi.sketchDraftStartMin = null;
      planUi.selectedBlockId = planUi.selectedBlockId === id ? null : id;
      renderPlanView();
      if (closedEditor) syncAppNav('pop-if-match');
      if (planUi.selectedBlockId) {
        byId('plan-day-sheet')?.querySelector?.('.plan-stream-row.is-selected')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      }
      return true;
    }
    return false;
  };

  const daySheet = byId('plan-day-sheet');
  const agendaPane = byId('plan-agenda-pane');
  bindDaylineDrag({
    hostEl: agendaPane, vertical: false, getDateKeyFn: getPlanSelectedKey,
    onMoveFn: (id, val, dk) => movePlanDateBlock(dk, id, val),
    onResizeFn: (id, val, dk) => resizePlanDateBlock(dk, id, val),
    getReadoutEl: () => agendaPane.querySelector('[data-plan-ribbon-note]')
  });
  const studioHost = byId('plan-studio-host');
  bindDaylineDrag({
    hostEl: studioHost, vertical: true, getDateKeyFn: getPlanSelectedKey,
    onMoveFn: (id, val, dk) => movePlanDateBlock(dk, id, val),
    onResizeFn: (id, val, dk) => resizePlanDateBlock(dk, id, val),
    getReadoutEl: () => byId('plan-studio-window')
  });
  onClick('plan-studio-host', (ev) => {
    if (studioHost.dataset.suppressClick === '1') return;
    if (activatePlanTimelineTarget(ev.target)) ev.stopPropagation();
  });
  studioHost.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    if (!ev.target.closest('[data-dl-point-id]') && !ev.target.closest('[data-dl-slot-min]') && !ev.target.closest('[data-dl-block-id]') && !ev.target.closest('[data-dl-pocket-start]')) return;
    ev.preventDefault();
    ev.stopPropagation();
    activatePlanTimelineTarget(ev.target);
  });

  const savePlanSheetHeadline = (inp, immediate) => {
    if (!inp || storage.getMode() === 'readonly') return;
    const dk = inp.dataset.planHeadlineDate;
    if (!dk) return;
    const nextVal = String(inp.value || '').trim().slice(0, 300);
    const prevVal = state.days[dk]?.headline || '';
    const isDirty = planHeadlineDirtyKey === dk;
    if (nextVal === prevVal && !(immediate && isDirty)) return;
    planHeadlineDirtyKey = immediate ? null : dk;
    const st = byId('plan-sheet-foot')?.querySelector?.('[data-plan-headline-status]');
    if (st) st.textContent = nextVal ? (immediate ? 'Saved' : 'Saving…') : '';
    if (!saveDayHeadlineText(dk, nextVal, immediate, true)) {
      planHeadlineDirtyKey = null;
      if (st) st.textContent = prevVal ? 'Saved' : '';
    }
  };

  onClick('plan-day-sheet', (ev) => {
    if (ev.target.closest('.plan-form')) return;
    if (agendaPane.dataset.suppressClick === '1') return;
    if (ev.target.closest('#plan-agenda-pane') && activatePlanTimelineTarget(ev.target)) return;

    const tabBtn = ev.target.closest('[data-plan-day-tab]');
    if (tabBtn) { setPlanDayTab(tabBtn.dataset.planDayTab); return; }
    const toggleRhy = ev.target.closest('[data-plan-toggle-rhythm]');
    if (toggleRhy) { togglePlanRhythmPicker(); return; }
    const modeBtn = ev.target.closest('[data-plan-day-mode]');
    if (modeBtn) {
      planUi.rhythmOpen = false;
      setDateDayMode(modeBtn.dataset.planDate, modeBtn.dataset.planDayMode);
      return;
    }
    const addEvt = ev.target.closest('[data-plan-add-event]');
    if (addEvt) { openCalendarEventEditor(null, addEvt.dataset.planAddEvent); return; }
    const editEvt = ev.target.closest('[data-plan-edit-event]');
    if (editEvt) { openCalendarEventEditor(editEvt.dataset.planEditEvent); return; }
    const skipOcc = ev.target.closest('[data-plan-skip-occ-evt]');
    if (skipOcc) { skipCalendarEventOccurrence(skipOcc.dataset.planSkipOccEvt, skipOcc.dataset.planSkipOccDate); return; }
    const delEvt = ev.target.closest('[data-plan-delete-event]');
    if (delEvt) { deleteCalendarEvent(delEvt.dataset.planDeleteEvent); return; }
    const fillPk = ev.target.closest('[data-plan-fill-pocket-start]');
    if (fillPk) {
      fillOpenPocketWithBlocks(fillPk.dataset.planDate, Number(fillPk.dataset.planFillPocketStart), Number(fillPk.dataset.planFillPocketEnd));
      return;
    }
    const addSk = ev.target.closest('[data-plan-add-sketch]');
    if (addSk) { openPlanSketchEditor(null, addSk.dataset.planAddSketch); return; }
    const editBlk = ev.target.closest('[data-plan-edit-block-id]');
    if (editBlk) { openPlanSketchEditor(null, editBlk.dataset.planDate, editBlk.dataset.planEditBlockId); return; }
    const loadBtn = ev.target.closest('[data-plan-load-focus]');
    if (loadBtn) { loadPlannedBlockIntoFocus(loadBtn.dataset.planLoadFocus, { switchToFocus: true }); return; }
    const pinBtn = ev.target.closest('[data-plan-pin-block-id]');
    if (pinBtn) { pinUnscheduledBlock(pinBtn.dataset.planDate, pinBtn.dataset.planPinBlockId); return; }
    const delBlk = ev.target.closest('[data-plan-del-block-id]');
    if (delBlk) { removePlanDateBlock(delBlk.dataset.planDate, delBlk.dataset.planDelBlockId); return; }
    const delRest = ev.target.closest('[data-plan-del-rest-id]');
    if (delRest) { removeRestBlock(delRest.dataset.planDate, delRest.dataset.planDelRestId); return; }
    const rateBtn = ev.target.closest('[data-plan-rate-val]');
    if (rateBtn) {
      const idx = Number(rateBtn.dataset.planRateIdx);
      const val = Number(rateBtn.dataset.planRateVal);
      if (Number.isInteger(idx) && idx >= 0) setSessionRating(idx, val, rateBtn.dataset.planRateDate);
      return;
    }
    const delSess = ev.target.closest('[data-plan-del-sess-idx]');
    if (delSess) {
      const idx = Number(delSess.dataset.planDelSessIdx);
      if (Number.isInteger(idx) && idx >= 0) {
        handleSessionDeleteClick(idx, delSess.dataset.planDelSessKey || '', delSess.dataset.planDelSessDate || null);
      }
      return;
    }
    const logDate = ev.target.closest('[data-plan-log-date]');
    if (logDate) { openManualLogModal(logDate.dataset.planLogDate); return; }
    const resGoal = ev.target.closest('[data-plan-resume-goal]');
    if (resGoal) { resumeGoalFromPlan(resGoal.dataset.planResumeGoal); return; }
    const resNote = ev.target.closest('[data-plan-resume-note]');
    if (resNote) { openGoalLastDomainNote(resNote.dataset.planResumeNote); return; }
    const manGoal = ev.target.closest('[data-plan-manage-goal]');
    if (manGoal) { openGoalManager(false, manGoal.dataset.planManageGoal); return; }
    const openDiary = ev.target.closest('[data-plan-open-diary]');
    if (openDiary) { openDiaryForDate(openDiary.dataset.planOpenDiary); return; }
    const selRow = ev.target.closest('[data-plan-select-block]');
    if (selRow && !ev.target.closest('button')) {
      const id = selRow.dataset.planSelectBlock;
      if (id) {
        planUi.selectedBlockId = planUi.selectedBlockId === id ? null : id;
        renderPlanView();
      }
    }
  });

  daySheet.addEventListener('keydown', (ev) => {
    if (ev.target.closest('.plan-form')) return;
    if ((ev.key === 'Enter' || ev.key === ' ') && (ev.target.closest('[data-dl-point-id]') || ev.target.closest('[data-dl-slot-min]') || ev.target.closest('[data-dl-block-id]') || ev.target.closest('[data-dl-pocket-start]'))) {
      ev.preventDefault();
      ev.stopPropagation();
      activatePlanTimelineTarget(ev.target);
      return;
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target?.dataset?.planSelectBlock) {
      ev.preventDefault();
      const id = ev.target.dataset.planSelectBlock;
      planUi.selectedBlockId = planUi.selectedBlockId === id ? null : id;
      renderPlanView();
      return;
    }
    if (ev.key !== 'Enter') return;
    const inp = ev.target.closest('[data-plan-headline-date]');
    if (!inp) return;
    ev.preventDefault();
    savePlanSheetHeadline(inp, true);
    inp.blur();
  });

  const sheetFoot = byId('plan-sheet-foot');
  sheetFoot.addEventListener('input', (ev) => {
    const inp = ev.target.closest?.('[data-plan-headline-date]');
    if (inp) savePlanSheetHeadline(inp, false);
  });
  sheetFoot.addEventListener('focusout', (ev) => {
    const inp = ev.target.closest?.('[data-plan-headline-date]');
    if (inp) savePlanSheetHeadline(inp, true);
  });

  onClick('plan-sk-dur-presets', (ev) => {
    const chip = ev.target.closest('[data-plan-dur-preset]');
    if (!chip || chip.disabled) return;
    byId('plan-sk-duration').value = chip.dataset.planDurPreset;
    syncDurPresetChips('plan-sk-dur-presets', 'plan-dur-preset', chip.dataset.planDurPreset, storage.getMode() === 'readonly');
  });
  byId('plan-sk-duration').addEventListener('input', (ev) => {
    syncDurPresetChips('plan-sk-dur-presets', 'plan-dur-preset', ev.target.value, storage.getMode() === 'readonly');
  });

  onClick('btn-plan-evt-mode-interval', () => setPlanEventTimeMode('interval'));
  onClick('btn-plan-evt-mode-point', () => setPlanEventTimeMode('point'));
  onClick('btn-plan-evt-mode-allday', () => setPlanEventTimeMode('allDay'));
  onClick('btn-plan-evt-more', () => togglePlanEvtMore());
  byId('plan-evt-repeat').addEventListener('change', () => { renderPlanEditors(getPlanSelectedKey()); });
  onClick('plan-evt-rec-days', (ev) => {
    const btn = ev.target.closest('[data-plan-rec-dow]');
    if (!btn || btn.disabled) return;
    const dow = Number(btn.dataset.planRecDow);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) return;
    const set = new Set(planUi.evtRecWeekdays || []);
    if (set.has(dow) && set.size > 1) set.delete(dow);
    else set.add(dow);
    planUi.evtRecWeekdays = Array.from(set).sort((a, b) => a - b);
    renderPlanEditors(getPlanSelectedKey());
  });
  byId('plan-evt-start-date').addEventListener('change', () => {
    const st = byId('plan-evt-start-date').value;
    const en = byId('plan-evt-end-date');
    if (st && (planUi.evtDraftTimeMode === 'point' || !en.value || en.value < st)) en.value = st;
  });
  byId('plan-evt-start-time').addEventListener('change', () => {
    if (planUi.evtDraftTimeMode !== 'interval' || byId('plan-evt-start-date').value !== byId('plan-evt-end-date').value) return;
    const sm = parseClockToMin(byId('plan-evt-start-time').value);
    const em = parseClockToMin(byId('plan-evt-end-time').value);
    if (sm !== null && (em === null || em <= sm)) byId('plan-evt-end-time').value = formatMinAsClock(Math.min(1439, sm + 30));
  });
  onClick('btn-plan-evt-cancel', closeCalendarEventEditor);
  onClick('btn-plan-evt-save', saveCalendarEvent);
  ['plan-evt-title', 'plan-evt-start-time', 'plan-evt-end-time'].forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveCalendarEvent(); } });
  });
  onClick('btn-plan-sk-kind-pinned', () => setPlanSketchKind('anchored'));
  onClick('btn-plan-sk-kind-bead', () => setPlanSketchKind('bead'));
  byId('plan-sk-bucket-select').addEventListener('change', (ev) => { planUi.sketchDraftBucket = ev.target.value; });
  onClick('btn-plan-sk-cancel', closePlanSketchEditor);
  onClick('btn-plan-sk-save', savePlanSketch);
  ['plan-sk-start-time', 'plan-sk-duration', 'plan-sk-intent'].forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); savePlanSketch(); } });
  });
}
