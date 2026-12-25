/* =========================================================================
 * 5C-3. NATIVE CALENDAR & PLAN VIEW (HAIRLINE MONTH, SINGLE-AXIS WEEK,
 *       UNIFIED EDITORIAL DAY SHEET & MULTI-MONTH HORIZON)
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

function buildPlanAgendaItems(dateKey, proj) {
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const timed = [];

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
    const sortMin = Number.isInteger(blk.plannedStartMin) ? toLogicalDayMin(blk.plannedStartMin, cut) : 1900;
    timed.push({
      kind: 'planned',
      sortMin,
      order: 1,
      timeLbl: Number.isInteger(blk.plannedStartMin) ? formatPlannedStartLabel(blk.plannedStartMin, cut) : 'Planned',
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

function buildPlanStreamRow(item, dateKey, isToday, readOnly) {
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
    const timeLbl = isBead ? `○ ${getBucketLabel(blk.bucket).slice(0, 4)}` : item.timeLbl;
    return el('div', { className: 'plan-stream-row is-planned' + (isSel ? ' is-selected' : ''), dataset: { accent: labels.accentToken } },
      el('div', { className: 'plan-stream-main' },
        el('span', { className: 'plan-stream-time mono' }, timeLbl),
        el('div', { className: 'plan-stream-copy' },
          el('div', { className: 'plan-item-title', title: headline }, headline),
          el('div', { className: 'plan-item-sub mono' }, `${blk.plannedMin}m · ${isBead ? getBucketLabel(blk.bucket) : 'Planned'} · ${labels.goalName}`)
        ),
        live
          ? el('span', { className: 'tag-pill tag-domain' }, 'Active')
          : el('div', { className: 'plan-stream-end' },
              isToday && el('button', { type: 'button', className: 'btn-sage-soft btn-xs', disabled: readOnly, dataset: { planLoadFocus: blk.id } }, 'Focus'),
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

function buildPlanStudioSelectionCard(dateKey, proj, isToday, readOnly) {
  const selId = planUi.selectedBlockId;
  if (!selId) return null;
  const planned = proj.plannedBlocks.find((b) => b.id === selId);
  if (planned) {
    return buildPlanStreamRow({
      kind: planned.state === 'bead' ? 'bead' : 'planned',
      timeLbl: Number.isInteger(planned.plannedStartMin) ? formatPlannedStartLabel(planned.plannedStartMin) : 'Planned',
      blk: planned
    }, dateKey, isToday, readOnly);
  }
  const insIdx = proj.inscribedBlocks.findIndex((b) => b.id === selId);
  if (insIdx >= 0) {
    const blk = proj.inscribedBlocks[insIdx];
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

function renderPlanDaySheet(dateKey, mode) {
  const proj = getDayProjection(state, dateKey);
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

  const floorText = isRestDay
    ? 'Rest Day · 0 floor'
    : (floor === 0
        ? `${DAY_MODE_META[dayMode]?.label || 'Light'} · 0 floor`
        : `${formatFloorRatio(proj.floorDone, floor, unit)} floor`);
  const metaNodes = [
    el('span', { className: met ? 'plan-day-meta-met' : '' }, floorText)
  ];
  if (unit !== 'minutes' && sum.focusMinutes > 0) metaNodes.push(el('span', null, `· ${formatDurationCompact(sum.focusMinutes)}`));
  if (plannedCount > 0) metaNodes.push(el('span', null, `· ${plannedCount} planned`));
  if (proj.events.length > 0) metaNodes.push(el('span', null, `· ${proj.events.length} ${proj.events.length === 1 ? 'event' : 'events'}`));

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
  const srcParts = [];
  if (rhythm.isPinned) srcParts.push('Pinned for this day');
  else if (rhythm.modeSource === 'day') srcParts.push('Custom day override');
  else srcParts.push(`From ${dowName || 'weekly'} schedule`);
  if (rhythm.season) srcParts.push(rhythm.season.name);

  const barNodes = [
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

  const agendaPane = byId('plan-agenda-pane');
  const hoursPane = byId('plan-hours-pane');
  agendaPane.hidden = isHours;
  hoursPane.hidden = !isHours;

  if (isHours) {
    renderPlanHoursStudio(dateKey, proj, isToday, readOnly);
  } else {
    const nodes = [];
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
        ...timed.map((item) => buildPlanStreamRow(item, dateKey, isToday, readOnly))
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

    agendaPane.replaceChildren(...nodes);
  }

  const footEl = byId('plan-sheet-foot');
  footEl.hidden = !isPastOrToday;
  if (isPastOrToday) {
    const hasDiary = noteRepo.hasKey(diaryNoteKey(dateKey));
    const headlineVal = proj.day.headline || '';
    const diaryCls = (hasDiary ? 'btn-sage-soft' : 'btn-ghost') + ' btn-xs';
    const diaryTitle = hasDiary ? `Open saved diary entry for ${dateKey}` : `Write a longer diary entry for ${dateKey}`;
    const diaryTxt = hasDiary ? 'Diary · ●' : 'Diary';
    const existingInp = footEl.querySelector?.('[data-plan-headline-date]');
    const existingSt = footEl.querySelector?.('[data-plan-headline-status]');
    const existingDiary = footEl.querySelector?.('[data-plan-open-diary]');
    if (existingInp && existingSt && existingDiary) {
      const sameDate = existingInp.dataset.planHeadlineDate === dateKey;
      existingInp.readOnly = readOnly;
      if (!sameDate) {
        existingInp.dataset.planHeadlineDate = dateKey;
        existingInp.setAttribute('aria-label', `1-Line Day Headline for ${dateKey}`);
        existingInp.value = headlineVal;
        existingSt.textContent = '';
      } else if (document.activeElement !== existingInp && existingInp.value !== headlineVal) {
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

function renderPlanHoursStudio(selectedKey, proj, isToday, readOnly) {
  const ctx = buildDaylineRenderContext(selectedKey, proj, state);
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const floorMin = Math.min(cut, ctx.win.startMin);
  const maxEnd = 1440 + cut;
  const win = {
    startMin: Math.max(floorMin, ctx.win.startMin - (planUi.studioPadBeforeMin || 0)),
    endMin: Math.min(maxEnd, ctx.win.endMin + (planUi.studioPadAfterMin || 0))
  };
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
  const selCard = buildPlanStudioSelectionCard(selectedKey, proj, isToday, readOnly);
  selHost.hidden = !selCard;
  if (selCard) selHost.replaceChildren(selCard);
  else selHost.replaceChildren();

  byId('plan-studio-host').replaceChildren(
    renderDaylineSvg({
      stateRef: state, dateKey: selectedKey, projection: proj, density: 'studio',
      interactive: !readOnly, selectedId: planUi.selectedBlockId,
      ...ctx, win
    })
  );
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
  const revs = typeof storage !== 'undefined'
    ? `${storage.getRev('days')}:${storage.getRev('calendar')}:${storage.getRev('goals')}:${storage.getRev('config')}`
    : String(state.clock?.seq ?? 0);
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

const planWeekCache = { stateRef: null, sig: '', selectedKey: '' };

function buildPlanWeekSig(wkDates, todayKey, readOnly) {
  const win = state.config.dayWindow || DEFAULT_DAY_WINDOW;
  const pulse = wkDates.includes(todayKey) ? buildDaylinePulseKey(Date.now()) : '';
  const selBlk = planUi.selectedBlockId || '';
  return `${wkDates[0]}|${readOnly ? 1 : 0}|${selBlk}|${pulse}|${win.dayStartMin}-${win.dayEndMin}|${state.config.focusMin}:${state.config.restMin}|${buildPlanBaseSig(wkDates, todayKey)}`;
}

function renderPlanWeekView(cursorKey, selectedKey, todayKey) {
  const wkDates = getWeekDates(cursorKey);
  const readOnly = storage.getMode() === 'readonly';
  const ledgerEl = byId('plan-week-ledger');
  const weekSig = buildPlanWeekSig(wkDates, todayKey, readOnly);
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

  ledgerEl.replaceChildren(axisRow, ...dayRows);
  ledgerEl.dataset.weekScrollReset = '1';
  planWeekCache.stateRef = state;
  planWeekCache.sig = weekSig;
  planWeekCache.selectedKey = wantSelKey;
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

function syncHorizonViewportBand(svgElRef, span, startDay, totalDays, labelW, chartW) {
  if (!svgElRef) return;
  const toX = (iso) => {
    const dn = civilDayNumber(iso);
    if (dn === null) return labelW;
    const ratio = Math.max(0, Math.min(1, (dn - startDay) / totalDays));
    return labelW + ratio * chartW;
  };
  const x1 = toX(span.startIso);
  const x2 = toX(span.endExclIso);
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
  const revs = typeof storage !== 'undefined'
    ? `${storage.getRev('goals')}:${storage.getRev('config')}`
    : String(state.clock?.seq ?? 0);
  const goalBits = (state.goals || []).map((g) => `${g.id}:${g.status}:${g.kind}:${g.name}:${g.startDate || ''}:${g.targetDate || ''}:${g.accentToken || ''}:${g.phases?.length || 0}:${g.cycles?.length || 0}:${g.pauseState?.resumeDate || ''}`).join(',');
  const seasonBits = (state.config.seasons || []).map((sn) => `${sn.id}:${sn.name}:${sn.startDate}:${sn.endDate}:${sn.unit}`).join(',');
  return `${baseMonth}|${monthsCount}|${todayKey}|${revs}|${goalBits}|${seasonBits}`;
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
    for (const m of [3, 6, 12]) {
      setActiveTab(`btn-hz-span-${m}`, cleanM === m, 'aria-pressed');
    }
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
  const toX = (iso) => {
    const dn = civilDayNumber(iso);
    if (dn === null) return labelW;
    const ratio = Math.max(0, Math.min(1, (dn - startDay) / totalDays));
    return labelW + ratio * chartW;
  };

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
    const createdIso = g.createdAt > 0 ? localDateKey(new Date(g.createdAt)) : '';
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

function parkPlanEditors() {
  const dock = byId('plan-editors-dock');
  if (!dock) return;
  const agendaPane = byId('plan-agenda-pane');
  const keepHours = planUi.dayTab === 'hours';
  const forms = [
    [byId('plan-event-editor'), planUi.eventFormOpen],
    [byId('plan-sketch-editor'), planUi.sketchFormOpen]
  ];
  for (const [formEl, isOpen] of forms) {
    if (!formEl || formEl.parentElement === dock) continue;
    const inAgenda = Boolean(agendaPane && agendaPane.contains?.(formEl));
    if (!isOpen || inAgenda || !keepHours) dock.append(formEl);
  }
}

function mountPlanEditorInSheet(formEl, isOpen) {
  const dock = byId('plan-editors-dock');
  if (!formEl) return;
  let target = dock;
  if (isOpen) {
    const sheet = byId('plan-day-sheet');
    const slotKey = planUi.dayTab === 'hours' ? 'studio-editor' : 'editor';
    const slot = sheet && !sheet.hidden ? sheet.querySelector?.(`[data-plan-slot="${slotKey}"]`) : null;
    if (slot) target = slot;
  }
  if (target && formEl.parentElement !== target) target.append(formEl);
}

function renderPlanEditors(selectedKey) {
  const readOnly = storage.getMode() === 'readonly';
  const evtForm = byId('plan-event-editor');
  mountPlanEditorInSheet(evtForm, planUi.eventFormOpen);
  evtForm.hidden = !planUi.eventFormOpen;
  if (planUi.eventFormOpen) {
    const isEdit = Boolean(planUi.editingEventId);
    byId('plan-evt-form-title').textContent = isEdit ? 'Edit Event' : 'Add Event';
    byId('btn-plan-evt-save').textContent = isEdit ? 'Save Event' : 'Add Event';
    byId('btn-plan-evt-save').disabled = readOnly;
    byId('plan-evt-title').readOnly = readOnly;
    byId('plan-evt-kind').disabled = readOnly;
    const goalSel = byId('plan-evt-goal');
    const curGoalVal = planUi.evtDraftGoalId !== null ? planUi.evtDraftGoalId : (goalSel.value || '');
    const goalOpts = [el('option', { value: '' }, 'None (General)')];
    for (const g of orderedGoalsList()) {
      if (isGoalTerminal(g) && g.id !== curGoalVal) continue;
      goalOpts.push(el('option', { value: g.id }, `${g.name} (${g.kind === 'track' ? 'Track' : 'Goal'})`));
    }
    goalSel.replaceChildren(...goalOpts);
    goalSel.value = curGoalVal;
    planUi.evtDraftGoalId = null;
    goalSel.disabled = readOnly;

    const tm = CALENDAR_TIME_MODES.includes(planUi.evtDraftTimeMode) ? planUi.evtDraftTimeMode : 'interval';
    const isInt = tm === 'interval';
    const isPt = tm === 'point';
    const isAll = tm === 'allDay';
    for (const [btnId, active] of [
      ['btn-plan-evt-mode-interval', isInt],
      ['btn-plan-evt-mode-point', isPt],
      ['btn-plan-evt-mode-allday', isAll]
    ]) {
      const b = byId(btnId);
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
      b.disabled = readOnly;
    }
    byId('plan-evt-start-date-lbl').textContent = (isPt || !planUi.evtMoreOpen) ? 'Date' : 'Start Date';
    byId('plan-evt-end-date-field').hidden = isPt;
    byId('plan-evt-start-date').disabled = readOnly;
    byId('plan-evt-end-date').disabled = readOnly;
    byId('plan-evt-time-row').hidden = isAll;
    byId('plan-evt-start-time-lbl').textContent = isPt ? 'Time' : 'Start';
    byId('plan-evt-end-time-field').hidden = isPt;
    byId('plan-evt-start-time').readOnly = readOnly;
    byId('plan-evt-end-time').readOnly = readOnly;

    const repVal = byId('plan-evt-repeat').value || 'none';
    const hasRep = repVal === 'daily' || repVal === 'weekly' || repVal === 'monthly' || repVal === 'yearly';
    byId('plan-evt-repeat').disabled = readOnly;
    byId('plan-evt-rec-interval-field').hidden = !hasRep;
    byId('plan-evt-rec-interval').readOnly = readOnly;
    byId('plan-evt-rec-weekly-row').hidden = repVal !== 'weekly';
    byId('plan-evt-rec-until-row').hidden = !hasRep;
    byId('plan-evt-rec-until').disabled = readOnly;
    byId('plan-evt-rec-days').querySelectorAll('[data-plan-rec-dow]').forEach((btn) => {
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

    const summaryBits = [];
    if (curGoalVal) {
      const linked = findGoalById(curGoalVal);
      if (linked) summaryBits.push(linked.name);
    }
    if (hasRep) summaryBits.push(`↻ ${repVal}`);
    const stD = byId('plan-evt-start-date').value;
    const enD = byId('plan-evt-end-date').value;
    if (!isPt && stD && enD && enD > stD) summaryBits.push('Multi-day');
    byId('plan-evt-meta').textContent = summaryBits.join(' · ');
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
    byId('btn-plan-sk-save').textContent = isEdit ? 'Save Changes' : (isBead ? 'Add Unscheduled' : 'Add Block');
    byId('btn-plan-sk-save').disabled = readOnly;
    const btnAnc = byId('btn-plan-sk-kind-pinned');
    const btnBead = byId('btn-plan-sk-kind-bead');
    btnAnc.classList.toggle('is-active', !isBead);
    btnAnc.setAttribute('aria-pressed', String(!isBead));
    btnAnc.disabled = readOnly;
    btnBead.classList.toggle('is-active', isBead);
    btnBead.setAttribute('aria-pressed', String(isBead));
    btnBead.disabled = readOnly;
    byId('plan-sk-start-field').hidden = isBead;
    byId('plan-sk-bucket-field').hidden = !isBead;
    const bSel = byId('plan-sk-bucket-select');
    bSel.disabled = readOnly;
    bSel.value = BLOCK_BUCKETS.includes(planUi.sketchDraftBucket) ? planUi.sketchDraftBucket : 'anytime';
    byId('plan-sk-start-time').readOnly = readOnly;
    byId('plan-sk-duration').readOnly = readOnly;
    byId('plan-sk-intent').readOnly = readOnly;
    if (planUi.sketchDraftStartMin !== null) {
      byId('plan-sk-start-time').value = formatMinAsClock(planUi.sketchDraftStartMin);
      planUi.sketchDraftStartMin = null;
    }
    const g = getActiveGoal();
    const d = getActiveDomain();
    syncDurPresetChips('plan-sk-dur-presets', 'plan-dur-preset', byId('plan-sk-duration').value, readOnly);
    byId('plan-sk-context').textContent = isEdit ? 'Adjust time, duration, or intent' : `${g.name} · ${d.name}`;
  }
}

function renderPlanView() {
  if (shellUi.activeView !== 'plan') return;
  shellUi.dirtyViews.delete('plan');

  const todayKey = activeDateKey;
  const selectedKey = getPlanSelectedKey();
  const cursorKey = getPlanCursorKey();
  const mode = planUi.mode === 'week' ? 'week' : 'month';
  const readOnly = storage.getMode() === 'readonly';

  setActiveTab('btn-plan-month', mode === 'month');
  setActiveTab('btn-plan-week', mode === 'week');
  byId('plan-period-label').textContent = formatPlanPeriodTitle(mode, cursorKey);

  const icsFeeds = getImportedIcsFeeds(state);
  const toolsOpen = Boolean(planUi.toolsOpen);
  const toolsDrawer = byId('plan-tools-drawer');
  toolsDrawer.hidden = !toolsOpen;
  const toolsBtn = byId('btn-plan-tools');
  const hasToolsBadge = Boolean(planUi.stampMode || icsFeeds.length > 0);
  toolsBtn.classList.toggle('is-on', toolsOpen || Boolean(planUi.stampMode));
  toolsBtn.setAttribute('aria-expanded', String(toolsOpen));
  toolsBtn.textContent = planUi.stampMode
    ? `Stamp: ${DAY_MODE_META[planUi.stampMode]?.short || 'Sched'} ${toolsOpen ? '▴' : '▾'}`
    : (icsFeeds.length > 0 ? `Tools · ${icsFeeds.length} ${toolsOpen ? '▴' : '▾'}` : `Tools ${toolsOpen ? '▴' : '▾'}`);
  if (hasToolsBadge) toolsBtn.title = 'Day Mode stamp bar, Rhythm Seasons, and .ics feeds';

  if (toolsOpen) {
    byId('plan-stamp-bar').querySelectorAll('[data-plan-stamp-pick]').forEach((btn) => {
      const act = planUi.stampMode === btn.dataset.planStampPick;
      btn.classList.toggle('is-active', act);
      btn.setAttribute('aria-pressed', String(act));
      btn.disabled = readOnly;
    });
    byId('btn-plan-ics-import').disabled = readOnly;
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

  lastPlanPulseKey = buildDaylinePulseKey(Date.now());
  if (storage.getMode() === 'idb' && !noteRepo.isIndexHydrated()) {
    void noteRepo.ensureIndex();
  }
  if (storage.getMode() === 'idb' && !storage.isAllDaysHydrated()) {
    const cutoff = storage.getDaysWindowCutoff();
    const needsOlder = !cutoff
      || selectedKey <= cutoff
      || cursorKey <= cutoff
      || (mode === 'month' && dateKeyOffset(cursorKey, -35) <= cutoff)
      || (mode === 'week' && dateKeyOffset(cursorKey, -7) <= cutoff);
    if (needsOlder) void storage.ensureAllDaysHydrated();
  }
}
