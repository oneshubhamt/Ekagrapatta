/* =========================================================================
 * 5C. PLAN CALENDAR VIEWS (MONTH, WEEK, HORIZON OVERVIEW & CACHES)
 * ========================================================================= */
function getPlanSelectedKey() {
  return isValidIsoDate(planUi.selectedDateKey) ? planUi.selectedDateKey : activeDateKey;
}

function getPlanCursorKey() {
  return isValidIsoDate(planUi.cursorDateKey) ? planUi.cursorDateKey : getPlanSelectedKey();
}

function getMonthGridDates(baseIso) {
  const p = parseIsoParts(baseIso) || parseIsoParts(localDateKey());
  const y = p.year;
  const m = p.month;
  const firstDn = civilToDayNum(y, m, 1);
  const startDn = getMondayDayNum(firstDn);
  const firstDowMon = firstDn - startDn;
  const daysInMonth = daysInCivilMonth(y, m);
  const totalCells = (firstDowMon + daysInMonth) > 35 ? 42 : 35;
  const out = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dn = startDn + i;
    const dateKey = dayNumToIso(dn);
    const cp = parseIsoParts(dateKey);
    const dow = (((dn + 4) % 7) + 7) % 7;
    out.push({
      dateKey,
      dayNum: cp ? cp.day : 0,
      inMonth: Boolean(cp && cp.month === m && cp.year === y),
      isWeekend: dow === 0 || dow === 6
    });
  }
  return out;
}

function getWeekDates(baseIso) {
  const dn = civilDayNumber(baseIso) ?? civilDayNumber(localDateKey());
  const monDn = getMondayDayNum(dn);
  return Array.from({ length: 7 }, (_, i) => dayNumToIso(monDn + i));
}

function getHorizonSpanRange(cursorKey, monthsCount = 6) {
  const cleanM = (monthsCount === 3 || monthsCount === 12) ? monthsCount : 6;
  const dt = parseIsoDate(cursorKey) || new Date();
  const startDt = new Date(dt.getFullYear(), dt.getMonth(), 1);
  const startIso = localDateKey(startDt);
  const endDt = new Date(dt.getFullYear(), dt.getMonth() + cleanM, 0);
  const endIso = localDateKey(endDt);
  const months = [];
  for (let i = 0; i < cleanM; i += 1) {
    const mDt = new Date(dt.getFullYear(), dt.getMonth() + i, 1);
    months.push({
      firstIso: localDateKey(mDt),
      label: (i === 0 || mDt.getMonth() === 0) ? formatDateLocale(mDt, 'mo-short-y2', { month: 'short', year: '2-digit' }) : formatDateLocale(mDt, 'mo-short', { month: 'short' })
    });
  }
  return { startIso, endIso, months, monthsCount: cleanM };
}

function formatPlanPeriodTitle(mode, cursorKey) {
  const dt = parseIsoDate(cursorKey) || new Date();
  if (mode === 'week') {
    const wk = getWeekDates(cursorKey);
    const d0 = parseIsoDate(wk[0]);
    const d6 = parseIsoDate(wk[6]);
    if (d0 && d6) {
      const sameYear = d0.getFullYear() === d6.getFullYear();
      const s0 = sameYear ? formatDateLocale(d0, 'mo-day', { month: 'short', day: 'numeric' }) : formatDateLocale(d0, 'nice-ymd', { month: 'short', day: 'numeric', year: 'numeric' });
      const s6 = formatDateLocale(d6, 'nice-ymd', { month: 'short', day: 'numeric', year: 'numeric' });
      return `${s0} – ${s6}`;
    }
    return `${wk[0]} – ${wk[6]}`;
  }
  return formatDateLocale(dt, 'mo-long-y', { month: 'long', year: 'numeric' });
}

function getCalendarKindLabel(kind) {
  if (kind === 'milestone') return 'Milestone';
  if (kind === 'blockout') return 'Rest / Travel';
  if (kind === 'external') return 'External';
  return 'Event';
}

function collectDayGoalAccents(proj, s = state) {
  const seen = new Set();
  const out = [];
  const addGoal = (goalId) => {
    if (!goalId || seen.has(goalId)) return;
    const g = findGoalById(goalId, s);
    if (!g) return;
    seen.add(goalId);
    out.push(sanitizeAccentToken(g.accentToken, g.kind));
  };
  for (const b of proj.inscribedBlocks) addGoal(b.goalId);
  for (const b of proj.plannedBlocks) addGoal(b.goalId);
  for (const c of proj.cues) addGoal(c.goalId);
  return out.slice(0, 3);
}

function getFloorBarQuartileClass(done, floor, met) {
  if (met) return 'is-q4 is-met';
  if (floor <= 0 || done <= 0) return '';
  const ratio = done / floor;
  if (ratio >= 0.75) return 'is-q3';
  if (ratio >= 0.5) return 'is-q2';
  return 'is-q1';
}


function indexMarkersByDate(startIso, endIso) {
  const map = new Map();
  for (const m of getGoalPhaseHorizonMarkers(state, startIso, endIso)) {
    if (!map.has(m.dateKey)) map.set(m.dateKey, []);
    map.get(m.dateKey).push(m);
  }
  return map;
}

const planMonthCache = { stateRef: null, sig: '', selectedKey: '' };

function buildPlanBaseSig(dateKeys, todayKey) {
  const revs = `${getStoreRevForState(state, 'days')}:${getStoreRevForState(state, 'calendar')}:${getStoreRevForState(state, 'goals')}:${getStoreRevForState(state, 'config')}`;
  const dayBits = [];
  for (let i = 0; i < dateKeys.length; i += 1) {
    const d = state.days?.[dateKeys[i]];
    if (d) dayBits.push(`${i}:${d.blocks?.length || 0}:${d.dayMode || ''}:${d.floorLocked?.value ?? ''}:${d.updatedAt || 0}`);
  }
  const goalBits = (state.goals || []).map((g) => `${g.id}:${g.status}:${g.targetDate || ''}:${g.accentToken || ''}:${g.phases?.length || 0}:${g.pauseState?.resumeDate || ''}`).join(',');
  const seasonBits = (state.config.seasons || []).map((sn) => `${sn.id}:${sn.startDate}:${sn.endDate}:${sn.unit}`).join(',');
  return `${todayKey}|${planUi.stampMode || ''}|${state.config.floorUnit}|${state.config.dayCutoffMin}|${revs}|${Object.keys(state.calendar || {}).length}|${dayBits.join(';')}|${goalBits}|${seasonBits}`;
}

function buildPlanMonthSig(cells, startIso, todayKey) {
  return `${startIso}|${cells.length}|${buildPlanBaseSig(cells.map((c) => c.dateKey), todayKey)}`;
}

function renderPlanMonthView(cursorKey, selectedKey, todayKey) {
  const cells = getMonthGridDates(cursorKey);
  const startIso = cells[0].dateKey;
  const endIso = cells[cells.length - 1].dateKey;
  const gridEl = byId('plan-month-grid');
  const monthSig = buildPlanMonthSig(cells, startIso, todayKey);
  if (
    planMonthCache.stateRef === state
    && planMonthCache.sig === monthSig
    && gridEl.childElementCount === cells.length
  ) {
    if (planMonthCache.selectedKey !== selectedKey) {
      const prevBtn = planMonthCache.selectedKey
        ? gridEl.querySelector(`[data-plan-select-date="${planMonthCache.selectedKey}"]`)
        : gridEl.querySelector('.plan-cell.is-selected');
      if (prevBtn) {
        prevBtn.classList.remove('is-selected');
        prevBtn.setAttribute('aria-pressed', 'false');
      }
      const nextBtn = gridEl.querySelector(`[data-plan-select-date="${selectedKey}"]`);
      if (nextBtn) {
        nextBtn.classList.add('is-selected');
        nextBtn.setAttribute('aria-pressed', 'true');
      }
      planMonthCache.selectedKey = selectedKey;
    }
    return;
  }

  const markersByDate = indexMarkersByDate(startIso, endIso);
  const eventsByDate = indexCalendarEventsByDate(state, startIso, endIso);

  const monthSeasons = (state.config.seasons || []).filter((sn) => sn && sn.endDate >= startIso && sn.startDate <= endIso);
  const seasonBar = byId('plan-month-season-bar');
  seasonBar.hidden = monthSeasons.length === 0;
  if (monthSeasons.length > 0) {
    seasonBar.replaceChildren(
      el('span', { className: 'fw-600' }, monthSeasons.map((sn) => {
        const u = sanitizeFloorUnit(sn.unit);
        return `${sn.name} (Std ${formatFloorValue(computeScheduledModeFloor(sn, u, 'standard'), u)})`;
      }).join(' · ')),
      el('span', { className: 'mono txt-xs' }, monthSeasons.length === 1 ? `${formatDateNice(monthSeasons[0].startDate, false)}–${formatDateNice(monthSeasons[0].endDate, false)}` : `${monthSeasons.length} seasons`)
    );
  }

  gridEl.replaceChildren(...cells.map((c) => {
    const dayMarkers = markersByDate.get(c.dateKey) || [];
    const proj = getDayProjection(state, c.dateKey, { events: eventsByDate.get(c.dateKey) || [], cues: dayMarkers });
    const sum = proj.summary;
    const floor = proj.floor;
    const mode = proj.dayMode;
    const met = proj.floorMet;
    const isRest = proj.isZeroRest;
    const isLight = mode === 'light';
    const isSprint = mode === 'sprint';
    const hasActivity = sum.focusMinutes > 0;
    const plannedCnt = proj.plannedBlocks.length;
    const evCnt = proj.events.length;
    const accents = collectDayGoalAccents(proj, state);
    const glyph = isRest ? '○' : (isSprint ? (met ? '●▸' : '◐▸') : (met ? '●' : ((hasActivity || isLight) ? '◐' : '')));
    const midParts = [];
    if (sum.focusMinutes > 0) midParts.push(formatDurationCompact(sum.focusMinutes));
    if (plannedCnt > 0) midParts.push(`${plannedCnt}p`);
    if (isRest && midParts.length === 0) midParts.push('Rest');
    else if (isLight && midParts.length === 0) midParts.push('Light');

    const barCls = hasActivity ? getFloorBarQuartileClass(proj.floorDone, floor, met) : '';
    const cls = 'plan-cell'
      + (c.isWeekend ? ' is-weekend' : '')
      + (!c.inMonth ? ' is-outside' : '')
      + (c.dateKey === todayKey ? ' is-today' : '')
      + (c.dateKey === selectedKey ? ' is-selected' : '')
      + (met ? ' is-met' : '')
      + (isRest ? ' is-rest' : '')
      + (planUi.stampMode ? ' is-stampable' : '');

    return el('button', {
      type: 'button', className: cls, dataset: { planSelectDate: c.dateKey },
      'aria-pressed': String(c.dateKey === selectedKey),
      'aria-label': `${formatDateNice(c.dateKey, true)}: ${isRest ? 'Rest Day' : (floor === 0 ? `${DAY_MODE_META[mode]?.label || 'Light'} (0 floor)` : `${formatFloorRatio(proj.floorDone, floor, proj.floorUnit)} floor`)}, ${sum.focusMinutes}m focused${plannedCnt ? `, ${plannedCnt} planned` : ''}${evCnt ? `, ${evCnt} events` : ''}`
    },
      el('div', { className: 'plan-cell-top' },
        el('span', { className: 'plan-cell-num' }, String(c.dayNum)),
        glyph && el('span', { className: 'plan-cell-glyph mono', 'aria-hidden': 'true' }, glyph)
      ),
      el('span', { className: 'plan-cell-mid mono' }, midParts.join(' · ') || ' '),
      el('div', { className: 'plan-cell-foot', 'aria-hidden': 'true' },
        el('div', { className: 'plan-cell-dots' },
          ...accents.map((tok) => el('span', { className: 'plan-dot', dataset: { accent: tok } })),
          (evCnt > 0 || dayMarkers.length > 0) && el('span', { className: 'plan-marker-chip', dataset: { accent: dayMarkers[0]?.accentToken || 'slate' } }, '◆')
        ),
        barCls && el('div', { className: 'plan-cell-bar' },
          el('span', { className: `plan-cell-bar-fill ${barCls}` })
        )
      )
    );
  }));
  planMonthCache.stateRef = state;
  planMonthCache.sig = monthSig;
  planMonthCache.selectedKey = selectedKey;
}

const planWeekCache = { stateRef: null, sig: '', baseSig: '', selectedKey: '', weekKey: '', sharedWin: null };

function buildPlanWeekBaseSig(wkDates, todayKey, readOnly) {
  const win = state.config.dayWindow || DEFAULT_DAY_WINDOW;
  const selBlk = planUi.selectedBlockId || '';
  return `${wkDates[0]}|${readOnly ? 1 : 0}|${selBlk}|${win.dayStartMin}-${win.dayEndMin}|${state.config.focusMin}:${state.config.restMin}|${buildPlanBaseSig(wkDates, todayKey)}`;
}

function buildPlanWeekSig(wkDates, todayKey, readOnly, baseSigOverride = null) {
  const pulse = wkDates.includes(todayKey) ? buildDaylinePulseKey(Date.now()) : '';
  return `${pulse}|${baseSigOverride ?? buildPlanWeekBaseSig(wkDates, todayKey, readOnly)}`;
}

function pulsePlanWeekTodayRow(cursorKey, selectedKey, todayKey, wakeNonInput = false) {
  const wkDates = getWeekDates(cursorKey);
  if (!wkDates.includes(todayKey)) return 'none';
  const ledgerEl = byId('plan-week-ledger');
  const readOnly = storage.getMode() === 'readonly';
  const baseSig = buildPlanWeekBaseSig(wkDates, todayKey, readOnly);
  const sharedWin = planWeekCache.sharedWin;
  if (planWeekCache.stateRef !== state || planWeekCache.baseSig !== baseSig || !sharedWin || ledgerEl.childElementCount !== 8) {
    return 'rebuild';
  }
  const todayRow = ledgerEl.querySelector(`[data-plan-week-date="${todayKey}"]`);
  const scroller = todayRow?.querySelector?.('.dl-svg-scroll');
  if (!todayRow || !scroller) return 'rebuild';
  if (shouldDeferDomRefresh(todayRow, wakeNonInput)) return 'deferred';
  const proj = getDayProjection(state, todayKey);
  const ctx = buildDaylineRenderContext(todayKey, proj, state);
  if (ctx.win.startMin < sharedWin.startMin || ctx.win.endMin > sharedWin.endMin) return 'rebuild';
  const prevLeft = scroller.scrollLeft;
  scroller.replaceChildren(renderDaylineSvg({
    stateRef: state, dateKey: todayKey, projection: proj, density: 'week',
    interactive: !readOnly, selectedId: todayKey === selectedKey ? planUi.selectedBlockId : null,
    ...ctx, win: sharedWin
  }));
  if (prevLeft > 0 && scroller.scrollLeft !== prevLeft) scroller.scrollLeft = prevLeft;
  planWeekCache.sig = buildPlanWeekSig(wkDates, todayKey, readOnly, baseSig);
  return 'patched';
}

function renderPlanWeekView(cursorKey, selectedKey, todayKey) {
  const wkDates = getWeekDates(cursorKey);
  const readOnly = storage.getMode() === 'readonly';
  const ledgerEl = byId('plan-week-ledger');
  const baseSig = buildPlanWeekBaseSig(wkDates, todayKey, readOnly);
  const weekSig = buildPlanWeekSig(wkDates, todayKey, readOnly, baseSig);
  const wantSelKey = selectedKey;
  if (
    planWeekCache.stateRef === state
    && planWeekCache.sig === weekSig
    && ledgerEl.childElementCount === 8
  ) {
    if (planWeekCache.selectedKey !== wantSelKey) {
      const prevRow = planWeekCache.selectedKey
        ? ledgerEl.querySelector(`[data-plan-week-date="${planWeekCache.selectedKey}"]`)
        : ledgerEl.querySelector('.plan-week-row.is-selected');
      if (prevRow) prevRow.classList.remove('is-selected');
      if (wantSelKey) {
        const nextRow = ledgerEl.querySelector(`[data-plan-week-date="${wantSelKey}"]`);
        if (nextRow) nextRow.classList.add('is-selected');
      }
      planWeekCache.selectedKey = wantSelKey;
    }
    return;
  }

  const markersByDate = indexMarkersByDate(wkDates[0], wkDates[6]);
  const eventsByDate = indexCalendarEventsByDate(state, wkDates[0], wkDates[6]);

  const rowsData = wkDates.map((dk) => {
    const proj = getDayProjection(state, dk, { events: eventsByDate.get(dk) || [], cues: markersByDate.get(dk) || [] });
    const ctx = buildDaylineRenderContext(dk, proj, state);
    return { dk, proj, ctx };
  });
  let minStart = Infinity;
  let maxEnd = -Infinity;
  let wkFocusMin = 0;
  let wkMetDays = 0;
  let wkActiveDays = 0;
  for (const r of rowsData) {
    if (r.ctx.win.startMin < minStart) minStart = r.ctx.win.startMin;
    if (r.ctx.win.endMin > maxEnd) maxEnd = r.ctx.win.endMin;
    wkFocusMin += r.proj.summary.focusMinutes;
    if (!r.proj.isZeroRest) {
      wkActiveDays += 1;
      if (r.proj.floorMet) wkMetDays += 1;
    }
  }
  const sharedWin = {
    startMin: Number.isFinite(minStart) ? minStart : DEFAULT_DAY_WINDOW.dayStartMin,
    endMin: Number.isFinite(maxEnd) ? maxEnd : DEFAULT_DAY_WINDOW.dayEndMin
  };

  const summaryBits = [];
  if (wkFocusMin > 0) summaryBits.push(formatDurationCompact(wkFocusMin));
  if (wkActiveDays > 0) summaryBits.push(`${wkMetDays}/${wkActiveDays} met`);
  const summaryText = summaryBits.length > 0 ? summaryBits.join(' · ') : 'Mon – Sun';

  const axisRow = el('div', { className: 'plan-week-axis' },
    el('span', { className: 'plan-week-summary mono' }, summaryText),
    el('div', { className: 'dl-svg-scroll' }, renderDaylineAxisSvg(sharedWin))
  );

  const dayRows = rowsData.map(({ dk, proj, ctx }) => {
    const sum = proj.summary;
    const floor = proj.floor;
    const mode = proj.dayMode;
    const plannedCnt = proj.plannedBlocks.length;
    const isRest = proj.isZeroRest;
    const wd = getCivilWeekday(dk);
    const isWeekend = wd === 0 || wd === 6;
    const subBits = [isRest ? 'Rest' : (floor === 0 ? (DAY_MODE_META[mode]?.short || 'Light') : formatFloorRatio(proj.floorDone, floor, proj.floorUnit))];
    if (sum.focusMinutes > 0 && proj.floorUnit !== 'minutes') subBits.push(formatDurationCompact(sum.focusMinutes));
    if (plannedCnt > 0) subBits.push(`${plannedCnt}p`);
    if (proj.events.length > 0) subBits.push(`${proj.events.length}e`);

    return el('div', {
      className: 'plan-week-row' + (isWeekend ? ' is-weekend' : '') + (dk === todayKey ? ' is-today' : '') + (dk === selectedKey ? ' is-selected' : ''),
      dataset: { planWeekDate: dk }
    },
      el('button', {
        type: 'button',
        className: 'plan-week-head-btn',
        dataset: { planOpenStudio: dk },
        'aria-label': `Inspect ${formatDateNice(dk, true)}`
      },
        el('div', { className: 'plan-week-date-row' },
          el('span', { className: 'plan-week-date' }, formatDateNice(dk, true)),
          planUi.stampMode
            ? el('span', { className: 'plan-week-stamp-btn' }, DAY_MODE_META[planUi.stampMode]?.short || 'Sched')
            : (dk === todayKey && el('span', { className: 'plan-week-today-dot', 'aria-hidden': 'true' }))
        ),
        el('span', { className: 'plan-week-sub mono', dataset: { planWeekSub: '1' } }, subBits.join(' · ')),
        proj.cues.length > 0 && el('div', { className: 'plan-cue-list' },
          ...proj.cues.slice(0, 2).map((c) => {
            const pfx = c.kind === 'target' ? '◆ ' : (c.kind === 'resume' ? '↻ ' : (c.kind === 'point' ? `◇ ${formatMinAsClock(c.timeMin)} ` : '▸ '));
            return el('span', { className: 'plan-cue-pill', dataset: { accent: c.accentToken || 'sage' } }, `${pfx}${c.label}`);
          })
        )
      ),
      el('div', { className: 'dl-svg-scroll' },
        renderDaylineSvg({
          stateRef: state, dateKey: dk, projection: proj, density: 'week',
          interactive: !readOnly, selectedId: dk === selectedKey ? planUi.selectedBlockId : null,
          ...ctx, win: sharedWin
        })
      )
    );
  });

  const nextWeekKey = `${wkDates[0]}|${sharedWin.startMin}-${sharedWin.endMin}`;
  const preserveScroll = planWeekCache.weekKey === nextWeekKey;
  let prevScrollLeft = 0;
  if (preserveScroll) {
    const scrollNodes = Array.from(ledgerEl.querySelectorAll('.dl-svg-scroll'));
    if (scrollNodes.length > 0) {
      const counts = new Map();
      for (const n of scrollNodes) counts.set(n.scrollLeft, (counts.get(n.scrollLeft) || 0) + 1);
      const activeNode = scrollNodes.find((n) => counts.get(n.scrollLeft) === 1);
      prevScrollLeft = activeNode ? activeNode.scrollLeft : scrollNodes[0].scrollLeft;
    }
  }
  ledgerEl.replaceChildren(axisRow, ...dayRows);
  if (preserveScroll) {
    if (prevScrollLeft > 0) {
      ledgerEl.querySelectorAll('.dl-svg-scroll').forEach((node) => {
        if (node.scrollLeft !== prevScrollLeft) node.scrollLeft = prevScrollLeft;
      });
    }
  } else {
    ledgerEl.dataset.weekScrollReset = '1';
  }
  planWeekCache.stateRef = state;
  planWeekCache.sig = weekSig;
  planWeekCache.baseSig = baseSig;
  planWeekCache.selectedKey = wantSelKey;
  planWeekCache.weekKey = nextWeekKey;
  planWeekCache.sharedWin = sharedWin;
}

const planHorizonCache = { stateRef: null, headerSig: '', svgSig: '', lastOpen: null, startDay: 0, totalDays: 28, labelW: 196, chartW: 604 };

function resolveHorizonBaseKey(cursorKey, todayKey, cleanM) {
  const curIso = isValidIsoDate(cursorKey) ? cursorKey : todayKey;
  const cp = parseIsoParts(curIso);
  const tp = parseIsoParts(todayKey);
  if (cp && tp) {
    const curMIdx = cp.year * 12 + (cp.month - 1);
    const todayMIdx = tp.year * 12 + (tp.month - 1);
    if (curMIdx >= todayMIdx && curMIdx < todayMIdx + cleanM) return todayKey;
  }
  return curIso;
}

function getPlanActivePeriodSpan(cursorKey, mode) {
  const clean = isValidIsoDate(cursorKey) ? cursorKey : activeDateKey;
  if (mode === 'week') {
    const wk = getWeekDates(clean);
    return { startIso: wk[0], endExclIso: dateKeyOffset(wk[6], 1), activeMonth: clean.slice(0, 7) };
  }
  const monthFirst = `${clean.slice(0, 7)}-01`;
  return { startIso: monthFirst, endExclIso: addCivilMonthsClamped(monthFirst, 1) || dateKeyOffset(monthFirst, 30), activeMonth: clean.slice(0, 7) };
}

function horizonDateToX(iso, startDay, totalDays, labelW, chartW) {
  const dn = civilDayNumber(iso);
  if (dn === null) return labelW;
  const ratio = Math.max(0, Math.min(1, (dn - startDay) / totalDays));
  return labelW + ratio * chartW;
}

function syncHorizonViewportBand(svgElRef, span, startDay, totalDays, labelW, chartW) {
  if (!svgElRef) return;
  const x1 = horizonDateToX(span.startIso, startDay, totalDays, labelW, chartW);
  const x2 = horizonDateToX(span.endExclIso, startDay, totalDays, labelW, chartW);
  const w = Math.max(4, x2 - x1);
  const band = svgElRef.querySelector?.('.hz-active-band');
  const cap = svgElRef.querySelector?.('.hz-active-cap');
  if (band) {
    band.setAttribute('x', x1.toFixed(1));
    band.setAttribute('width', w.toFixed(1));
  }
  if (cap) {
    cap.setAttribute('x', x1.toFixed(1));
    cap.setAttribute('width', w.toFixed(1));
  }
  svgElRef.querySelectorAll?.('.hz-month-lbl').forEach((lbl) => {
    const mo = (lbl.getAttribute('data-hz-open-month') || '').slice(0, 7);
    lbl.classList.toggle('is-active', mo === span.activeMonth);
  });
}

function buildPlanHorizonSig(baseMonth, monthsCount, todayKey) {
  const revs = `${getStoreRevForState(state, 'goals')}:${getStoreRevForState(state, 'config')}`;
  const goalBits = (state.goals || []).map((g) => `${g.id}:${g.status}:${g.kind}:${g.name}:${g.startDate || ''}:${g.targetDate || ''}:${g.accentToken || ''}:${g.phases?.length || 0}:${g.cycles?.length || 0}:${g.pauseState?.resumeDate || ''}`).join(',');
  const seasonBits = (state.config.seasons || []).map((sn) => `${sn.id}:${sn.name}:${sn.startDate}:${sn.endDate}:${sn.unit}`).join(',');
  return `${baseMonth}|${monthsCount}|${todayKey}|${state.config.dayCutoffMin}|${revs}|${goalBits}|${seasonBits}`;
}

function renderPlanHorizonView(cursorKey, todayKey) {
  const hzOpen = planUi.horizonOpen !== false;
  const cleanM = (planUi.horizonMonths === 3 || planUi.horizonMonths === 12) ? planUi.horizonMonths : 6;
  const baseKey = resolveHorizonBaseKey(cursorKey, todayKey, cleanM);
  const baseMonth = (isValidIsoDate(baseKey) ? baseKey : localDateKey()).slice(0, 7);
  const mode = planUi.mode === 'week' ? 'week' : 'month';
  const vpSpan = getPlanActivePeriodSpan(cursorKey, mode);
  const hzSig = buildPlanHorizonSig(baseMonth, cleanM, todayKey);
  const hostEl = byId('plan-horizon-host');
  const sameState = planHorizonCache.stateRef === state;
  const headerHit = sameState && planHorizonCache.headerSig === hzSig;
  const svgHit = sameState && planHorizonCache.svgSig === hzSig && hostEl.childElementCount > 0;

  if (planHorizonCache.lastOpen !== hzOpen || !sameState) {
    byId('btn-plan-horizon-toggle').setAttribute('aria-expanded', String(hzOpen));
    byId('plan-horizon-caret').textContent = hzOpen ? '▾' : '▸';
    byId('plan-horizon-body').hidden = !hzOpen;
    planHorizonCache.lastOpen = hzOpen;
  }
  if (headerHit && (!hzOpen || svgHit)) {
    if (hzOpen && svgHit) {
      syncHorizonViewportBand(hostEl.children[0], vpSpan, planHorizonCache.startDay, planHorizonCache.totalDays, planHorizonCache.labelW, planHorizonCache.chartW);
    }
    return;
  }

  const hz = getHorizonSpanRange(baseKey, cleanM);
  const openGoals = orderedGoalsList(state).filter((g) => !isGoalTerminal(g));
  const visibleSeasons = (state.config.seasons || []).filter((sn) => sn && sn.endDate >= hz.startIso && sn.startDate <= hz.endIso);
  const hasSeasons = visibleSeasons.length > 0;
  if (!headerHit) {
    byId('plan-horizon-span-bar')?.querySelectorAll('[data-hz-months]').forEach((btn) => {
      setActiveTab(btn, Number(btn.dataset.hzMonths) === cleanM, 'aria-pressed');
    });
    const spanRange = hz.months.length > 1 ? `${hz.months[0].label}–${hz.months[hz.months.length - 1].label}` : (hz.months[0]?.label || `${hz.monthsCount}m`);
    byId('plan-horizon-summary').textContent = hasSeasons
      ? `${spanRange} · ${openGoals.length} open · ${visibleSeasons.length} ${visibleSeasons.length === 1 ? 'season' : 'seasons'}`
      : `${spanRange} · ${openGoals.length} open`;
    planHorizonCache.stateRef = state;
    planHorizonCache.headerSig = hzSig;
    if (!sameState) planHorizonCache.svgSig = '';
  }
  if (!hzOpen) return;
  if (svgHit) {
    syncHorizonViewportBand(hostEl.children[0], vpSpan, planHorizonCache.startDay, planHorizonCache.totalDays, planHorizonCache.labelW, planHorizonCache.chartW);
    return;
  }

  const startDay = civilDayNumber(hz.startIso) ?? 0;
  const endDay = (civilDayNumber(hz.endIso) ?? startDay) + 1;
  const totalDays = Math.max(28, endDay - startDay);

  const overlaps = detectHorizonDeadlineOverlaps(state, hz.startIso, hz.endIso, 14);
  const ovEl = byId('plan-horizon-overlaps');
  ovEl.hidden = overlaps.length === 0;
  if (overlaps.length > 0) {
    ovEl.textContent = overlaps.map((o) => `Deadline overlap: "${o.first.name}" (${formatDateNice(o.first.targetDate, false)}) and "${o.second.name}" (${formatDateNice(o.second.targetDate, false)}) are ${o.gapDays === 0 ? 'on the same day' : `${o.gapDays}d apart`}.`).join(' ');
  }

  const labelW = 196;
  const chartW = 604;
  const width = labelW + chartW + 16;
  const headH = 34;
  const rowH = 40;
  const seasonRowOffset = hasSeasons ? 1 : 0;
  const totalRows = seasonRowOffset + Math.max(1, openGoals.length);
  const height = headH + totalRows * rowH + 10;
  const chartH = height - headH - 6;
  const toX = (iso) => horizonDateToX(iso, startDay, totalDays, labelW, chartW);

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'hz-svg',
    role: 'group',
    'aria-label': `Horizon timeline from ${hz.startIso} to ${hz.endIso}`
  });
  svg.append(svgEl('rect', { x: labelW, y: headH, width: chartW, height: chartH, rx: '6', class: 'hz-bg' }));

  const todayMonth = todayKey.slice(0, 7);
  const todayFirst = `${todayMonth}-01`;
  const todayNextFirst = addCivilMonthsClamped(todayFirst, 1) || dateKeyOffset(todayFirst, 30);
  if (todayNextFirst > hz.startIso && todayFirst <= hz.endIso) {
    const curX1 = toX(todayFirst < hz.startIso ? hz.startIso : todayFirst);
    const curX2 = toX(todayNextFirst > hz.endIso ? dateKeyOffset(hz.endIso, 1) : todayNextFirst);
    if (curX2 > curX1) {
      svg.append(svgEl('rect', {
        x: curX1.toFixed(1), y: headH, width: (curX2 - curX1).toFixed(1), height: chartH,
        class: 'hz-cur-month'
      }));
    }
  }

  for (let i = 0; i < hz.months.length; i += 1) {
    const mo = hz.months[i];
    const mx = toX(mo.firstIso);
    const nextIso = i + 1 < hz.months.length ? hz.months[i + 1].firstIso : dateKeyOffset(hz.endIso, 1);
    const mw = Math.max(8, toX(nextIso) - mx);
    svg.append(svgEl('rect', {
      x: mx.toFixed(1), y: headH, width: mw.toFixed(1), height: chartH,
      class: 'hz-month-hit', 'data-hz-open-month': mo.firstIso,
      'aria-hidden': 'true'
    }, svgEl('title', null, `Jump to ${mo.label}`)));
  }

  const vpX1 = toX(vpSpan.startIso);
  const vpX2 = toX(vpSpan.endExclIso);
  const vpW = Math.max(4, vpX2 - vpX1);
  svg.append(svgEl('rect', { x: vpX1.toFixed(1), y: headH, width: vpW.toFixed(1), height: chartH, class: 'hz-active-band' }));
  svg.append(svgEl('rect', { x: vpX1.toFixed(1), y: headH, width: vpW.toFixed(1), height: '2.5', rx: '1', class: 'hz-active-cap' }));

  for (const mo of hz.months) {
    const mx = toX(mo.firstIso);
    const moKey = mo.firstIso.slice(0, 7);
    const lblCls = 'hz-month-lbl' + (moKey === todayMonth ? ' is-current' : '') + (moKey === vpSpan.activeMonth ? ' is-active' : '');
    svg.append(svgEl('line', { x1: mx.toFixed(1), y1: headH, x2: mx.toFixed(1), y2: height - 6, class: 'hz-col-line' }));
    svg.append(svgEl('text', {
      x: (mx + 6).toFixed(1), y: '25', class: lblCls,
      role: 'button', tabindex: '0', 'data-hz-open-month': mo.firstIso,
      'aria-label': `Jump to ${mo.label}`
    }, mo.label));
  }

  if (hasSeasons) {
    const sY = headH;
    svg.append(svgEl('g', {
      class: 'hz-row-btn', role: 'button', tabindex: '0',
      'data-hz-open-seasons': '1', 'aria-label': 'Manage Rhythm Seasons in Settings'
    },
      svgEl('title', null, 'Manage Rhythm Seasons in Settings'),
      svgEl('rect', { x: '2', y: (sY + 3).toFixed(1), width: String(labelW - 8), height: String(rowH - 6), rx: '5', class: 'hz-row-hit' }),
      svgEl('text', { x: '6', y: (sY + 18).toFixed(1), class: 'hz-row-lbl' }, 'Rhythm Seasons'),
      svgEl('text', { x: '6', y: (sY + 31).toFixed(1), class: 'hz-row-sub' }, `${visibleSeasons.length} scheduled`)
    ));
    svg.append(svgEl('line', { x1: 0, y1: (sY + rowH).toFixed(1), x2: width - 16, y2: (sY + rowH).toFixed(1), class: 'hz-row-line' }));
    for (const sn of visibleSeasons) {
      const x1 = toX(sn.startDate < hz.startIso ? hz.startIso : sn.startDate);
      const x2 = toX(sn.endDate > hz.endIso ? dateKeyOffset(hz.endIso, 1) : dateKeyOffset(sn.endDate, 1));
      const sw = Math.max(10, x2 - x1);
      const u = sanitizeFloorUnit(sn.unit);
      const stdLbl = formatFloorValue(computeScheduledModeFloor(sn, u, 'standard'), u);
      const tip = `Season: ${sn.name} (${sn.startDate} → ${sn.endDate}) · Std ${stdLbl}`;
      svg.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': sn.startDate < hz.startIso ? hz.startIso : sn.startDate, 'aria-label': tip },
        svgEl('title', null, tip),
        svgEl('rect', { x: x1.toFixed(1), y: (sY + 8).toFixed(1), width: sw.toFixed(1), height: '24', rx: '4', class: 'hz-season-bar' }),
        truncateSvgLabel(sn.name, sw - 10) && svgEl('text', { x: (x1 + 5).toFixed(1), y: (sY + 23).toFixed(1), class: 'hz-season-lbl' }, truncateSvgLabel(sn.name, sw - 10))
      ));
    }
  }

  openGoals.forEach((g, idx) => {
    const ry = headH + (idx + seasonRowOffset) * rowH;
    const acc = sanitizeAccentToken(g.accentToken, g.kind);
    const statusLbl = getGoalStatusMeta(g.status).label;
    svg.append(svgEl('g', {
      class: 'hz-row-btn', role: 'button', tabindex: '0',
      'data-hz-open-goal': g.id, 'aria-label': `Manage ${g.name} in Goal Manager`
    },
      svgEl('title', null, `Open ${g.name} in Goal Manager`),
      svgEl('rect', { x: '2', y: (ry + 3).toFixed(1), width: String(labelW - 8), height: String(rowH - 6), rx: '5', class: 'hz-row-hit' }),
      svgEl('text', { x: '6', y: (ry + 18).toFixed(1), class: 'hz-row-lbl' }, truncateSvgLabel(g.name, labelW - 14)),
      svgEl('text', { x: '6', y: (ry + 31).toFixed(1), class: 'hz-row-sub' }, `${statusLbl} · ${g.kind === 'track' ? 'Track' : 'Goal'}`)
    ));
    if (idx < openGoals.length - 1) {
      svg.append(svgEl('line', { x1: 0, y1: (ry + rowH).toFixed(1), x2: width - 16, y2: (ry + rowH).toFixed(1), class: 'hz-row-line' }));
    }

    const rowG = svgEl('g', { 'data-accent': acc });
    const firstDatedPhase = g.kind === 'goal' ? (g.phases || []).find((p) => p && (p.startDate || p.endDate)) : null;
    const lastDatedPhase = g.kind === 'goal' ? [...(g.phases || [])].reverse().find((p) => p && (p.endDate || p.startDate)) : null;
    const firstDatedCycle = g.kind === 'track' ? (g.cycles || []).find((c) => c && (c.startDate || c.endDate)) : null;
    const createdIso = g.createdAt > 0 ? getLogicalDateKey(new Date(g.createdAt), state.config.dayCutoffMin) : '';
    const arcEnd = g.targetDate
      || (lastDatedPhase ? (lastDatedPhase.endDate || lastDatedPhase.startDate) : '')
      || (g.kind === 'track' ? hz.endIso : '');
    let arcStart = g.startDate
      || (firstDatedPhase ? (firstDatedPhase.startDate || firstDatedPhase.endDate) : '')
      || (firstDatedCycle ? (firstDatedCycle.startDate || firstDatedCycle.endDate) : '');
    if (!arcStart) {
      if (g.kind === 'track') arcStart = createdIso && createdIso <= hz.endIso ? createdIso : hz.startIso;
      else if (arcEnd && createdIso && createdIso <= arcEnd) arcStart = createdIso;
    }
    if (arcStart && arcEnd && arcEnd >= arcStart && arcEnd >= hz.startIso && arcStart <= hz.endIso) {
      const x1 = toX(arcStart < hz.startIso ? hz.startIso : arcStart);
      const x2 = toX(arcEnd > hz.endIso ? dateKeyOffset(hz.endIso, 1) : dateKeyOffset(arcEnd, 1));
      const aw = Math.max(8, x2 - x1);
      rowG.append(svgEl('rect', { x: x1.toFixed(1), y: (ry + 9).toFixed(1), width: aw.toFixed(1), height: '22', rx: '4', class: 'hz-arc-bar' }));
      rowG.append(svgEl('rect', { x: x1.toFixed(1), y: (ry + 9).toFixed(1), width: '3', height: '22', rx: '1.5', class: 'hz-arc-edge' }));
    }

    if (g.kind === 'track' && Array.isArray(g.cycles)) {
      for (const cy of g.cycles) {
        if (!cy || (!cy.startDate && !cy.endDate)) continue;
        const cs = cy.startDate || cy.endDate;
        const ce = cy.endDate || hz.endIso;
        if (ce < cs || ce < hz.startIso || cs > hz.endIso) continue;
        const cx1 = toX(cs < hz.startIso ? hz.startIso : cs);
        const cx2 = toX(ce > hz.endIso ? dateKeyOffset(hz.endIso, 1) : dateKeyOffset(ce, 1));
        const cw = Math.max(6, cx2 - cx1);
        const cyTip = `Cycle: ${g.name} · ${cy.name} (${cs}${cy.endDate ? ` → ${cy.endDate}` : ' → open'}) · ${cy.weeklyTargetDays}d/wk`;
        const cyLbl = truncateSvgLabel(cy.name, cw - 8);
        rowG.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': cs < hz.startIso ? hz.startIso : cs, 'aria-label': cyTip },
          svgEl('title', null, cyTip),
          svgEl('rect', { x: cx1.toFixed(1), y: (ry + 12).toFixed(1), width: cw.toFixed(1), height: '16', rx: '3', class: 'hz-phase-bar' + (cy.status === 'closed' ? ' is-closed' : '') }),
          cyLbl && svgEl('text', { x: (cx1 + 4).toFixed(1), y: (ry + 23).toFixed(1), class: 'hz-phase-lbl' }, cyLbl)
        ));
      }
    }

    if (g.kind === 'goal' && Array.isArray(g.phases)) {
      for (const ph of g.phases) {
        if (!ph.startDate && !ph.endDate) continue;
        const ps = ph.startDate || ph.endDate;
        const pe = ph.endDate || ph.startDate;
        if (pe < hz.startIso || ps > hz.endIso) continue;
        const px1 = toX(ps < hz.startIso ? hz.startIso : ps);
        const px2 = toX(pe > hz.endIso ? dateKeyOffset(hz.endIso, 1) : dateKeyOffset(pe, 1));
        const pw = Math.max(6, px2 - px1);
        const phTip = `Phase: ${g.name} · ${ph.name} (${ps} → ${pe})`;
        const phLbl = truncateSvgLabel(ph.name, pw - 8);
        rowG.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': ps < hz.startIso ? hz.startIso : ps, 'aria-label': phTip },
          svgEl('title', null, phTip),
          svgEl('rect', { x: px1.toFixed(1), y: (ry + 12).toFixed(1), width: pw.toFixed(1), height: '16', rx: '3', class: 'hz-phase-bar' }),
          phLbl && svgEl('text', { x: (px1 + 4).toFixed(1), y: (ry + 23).toFixed(1), class: 'hz-phase-lbl' }, phLbl)
        ));
      }
    }

    if (g.targetDate && g.targetDate >= hz.startIso && g.targetDate <= hz.endIso) {
      const tx = toX(g.targetDate);
      const ty = ry + 20;
      const dLeft = daysUntil(g.targetDate, todayKey);
      const etaLbl = dLeft === null ? '' : (dLeft === 0 ? 'Today' : (dLeft > 0 ? `${dLeft}d` : `${Math.abs(dLeft)}d ago`));
      const tTip = `Target: ${g.name} (${formatDateNice(g.targetDate, false)}${etaLbl ? ` · ${etaLbl}` : ''})`;
      const placeLeft = tx > (labelW + chartW - 52);
      rowG.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': g.targetDate, 'aria-label': tTip },
        svgEl('title', null, tTip),
        svgEl('polygon', { points: `${tx.toFixed(1)},${(ty - 6).toFixed(1)} ${(tx + 6).toFixed(1)},${ty.toFixed(1)} ${tx.toFixed(1)},${(ty + 6).toFixed(1)} ${(tx - 6).toFixed(1)},${ty.toFixed(1)}`, class: 'hz-target-diamond' }),
        etaLbl && svgEl('text', {
          x: (placeLeft ? (tx - 9) : (tx + 9)).toFixed(1),
          y: (ty + 3.5).toFixed(1),
          'text-anchor': placeLeft ? 'end' : 'start',
          class: 'hz-target-eta'
        }, etaLbl)
      ));
    }

    if (g.status === 'paused' && g.pauseState?.resumeDate && g.pauseState.resumeDate >= hz.startIso && g.pauseState.resumeDate <= hz.endIso) {
      const rx = toX(g.pauseState.resumeDate);
      const rTip = `Resume cue: ${g.name} (${g.pauseState.resumeDate})${g.pauseState.note ? ` — ${g.pauseState.note}` : ''}`;
      rowG.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': g.pauseState.resumeDate, 'aria-label': rTip },
        svgEl('title', null, rTip),
        svgEl('circle', { cx: rx.toFixed(1), cy: (ry + 20).toFixed(1), r: '5', class: 'hz-resume-dot' })
      ));
    }
    svg.append(rowG);
  });

  if (todayKey >= hz.startIso && todayKey <= hz.endIso) {
    const nx = toX(todayKey);
    svg.append(svgEl('line', { x1: nx.toFixed(1), y1: headH - 2, x2: nx.toFixed(1), y2: height - 4, class: 'hz-now-line' }));
    svg.append(svgEl('text', {
      x: Math.min(labelW + chartW - 22, Math.max(labelW + 18, nx)).toFixed(1),
      y: '11', 'text-anchor': 'middle', class: 'hz-now-tag'
    }, 'Today'));
  }

  hostEl.replaceChildren(svg);
  planHorizonCache.stateRef = state;
  planHorizonCache.svgSig = hzSig;
  planHorizonCache.startDay = startDay;
  planHorizonCache.totalDays = totalDays;
  planHorizonCache.labelW = labelW;
  planHorizonCache.chartW = chartW;
}

