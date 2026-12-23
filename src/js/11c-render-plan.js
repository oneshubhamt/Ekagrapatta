/* =========================================================================
 * 5C-3. NATIVE CALENDAR & PLAN VIEW (MONTH GRID, WEEK STACK & DAY STUDIO)
 * ========================================================================= */
function getPlanSelectedKey() {
  return parseIsoDate(planUi.selectedDateKey) ? planUi.selectedDateKey : activeDateKey;
}

function getPlanCursorKey() {
  return parseIsoDate(planUi.cursorDateKey) ? planUi.cursorDateKey : getPlanSelectedKey();
}

function getMonthGridDates(baseIso) {
  const dt = parseIsoDate(baseIso) || new Date();
  const y = dt.getFullYear();
  const m = dt.getMonth();
  const first = new Date(y, m, 1);
  const firstDowMon = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const totalCells = (firstDowMon + daysInMonth) > 35 ? 42 : 35;
  const startDt = new Date(y, m, 1 - firstDowMon);
  const out = [];
  for (let i = 0; i < totalCells; i += 1) {
    const cellDt = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate() + i);
    out.push({ dateKey: localDateKey(cellDt), dayNum: cellDt.getDate(), inMonth: cellDt.getMonth() === m });
  }
  return out;
}

function getWeekDates(baseIso) {
  const dt = parseIsoDate(baseIso) || new Date();
  const dowMon = (dt.getDay() + 6) % 7;
  const monday = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - dowMon);
  return Array.from({ length: 7 }, (_, i) => localDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));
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
      label: mDt.toLocaleDateString(undefined, { month: 'short', year: i === 0 || mDt.getMonth() === 0 ? '2-digit' : undefined })
    });
  }
  return { startIso, endIso, months, monthsCount: cleanM };
}

function formatPlanPeriodTitle(mode, cursorKey) {
  const dt = parseIsoDate(cursorKey) || new Date();
  if (mode === 'horizon') {
    const hz = getHorizonSpanRange(cursorKey, planUi.horizonMonths);
    return `${hz.months[0].label} – ${hz.months[hz.months.length - 1].label}`;
  }
  if (mode === 'day') return formatDateNice(cursorKey, true);
  if (mode === 'week') {
    const wk = getWeekDates(cursorKey);
    const d0 = parseIsoDate(wk[0]);
    const d6 = parseIsoDate(wk[6]);
    if (d0 && d6) {
      const sameYear = d0.getFullYear() === d6.getFullYear();
      const s0 = d0.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
      const s6 = d6.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      return `${s0} – ${s6}`;
    }
    return `${wk[0]} – ${wk[6]}`;
  }
  return dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function getCalendarKindLabel(kind) {
  if (kind === 'milestone') return 'Milestone';
  if (kind === 'blockout') return 'Rest / Travel';
  if (kind === 'external') return 'External';
  return 'Event';
}

function formatEventTimeSpan(evt) {
  const multi = Boolean(evt.endDate && evt.endDate !== evt.startDate);
  if (evt.allDay) {
    return multi ? `All day (${evt.startDate} → ${evt.endDate})` : 'All day';
  }
  const timeBit = `${formatMinAsClock(evt.startMin)}–${formatMinAsClock(evt.endMin)}`;
  return multi ? `${timeBit} (${evt.startDate} → ${evt.endDate})` : timeBit;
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

function buildPlanDayPanel(dateKey, showStudioBtn = true) {
  const proj = getDayProjection(state, dateKey);
  const sum = proj.summary;
  const rhythm = proj.rhythm;
  const floor = proj.floor;
  const unit = proj.floorUnit;
  const mode = proj.dayMode;
  const readOnly = storage.getMode() === 'readonly';
  const isToday = dateKey === activeDateKey;
  const isPastOrToday = dateKey <= activeDateKey;
  const plannedBlocks = [...sortPlannedBlocks(proj.plannedBlocks).filter((b) => b.state === 'anchored'), ...(proj.unscheduledBlocks || [])];
  const met = proj.floorMet;
  const isRestDay = proj.isZeroRest;
  const modeSuffix = rhythm.isPinned
    ? ' · Pinned'
    : (mode === 'sprint' ? ' · Sprint' : (mode === 'light' ? ' · Light' : (mode === 'rest' && floor > 0 ? ' · Rest' : '')));

  const nodes = [];
  nodes.push(el('div', { className: 'plan-day-head' },
    el('div', { className: 'min-w-0 flex-1' },
      el('h3', { className: 'plan-day-title' }, formatDateNice(dateKey, true)),
      el('div', { className: 'plan-day-meta mono' },
        el('span', { className: 'count-pill' + (met ? ' count-pill-sage' : '') }, isRestDay ? 'Rest Day (0 floor)' : (floor === 0 ? `${DAY_MODE_META[mode]?.label || 'Light'} (0 floor)` : `${formatFloorRatio(proj.floorDone, floor, unit)} floor${modeSuffix}`)),
        unit !== 'minutes' && sum.focusMinutes > 0 && el('span', null, formatDurationCompact(sum.focusMinutes)),
        plannedBlocks.length > 0 && el('span', null, `${plannedBlocks.length} planned`),
        proj.events.length > 0 && el('span', null, `${proj.events.length} ${proj.events.length === 1 ? 'event' : 'events'}`)
      )
    ),
    showStudioBtn && el('button', { type: 'button', className: 'btn-sage-soft btn-xs', dataset: { planOpenStudio: dateKey } }, 'Day Studio')
  ));

  const dowDt = parseIsoDate(dateKey);
  const dowName = dowDt ? (WEEKDAYS.find((w) => w.key === String(dowDt.getDay()))?.name || '') : '';
  const hasExplicitOverride = Boolean(proj.day.dayMode !== null || rhythm.isPinned);
  const srcParts = [];
  if (rhythm.isPinned) srcParts.push('Pinned for this day');
  else if (rhythm.modeSource === 'day') srcParts.push('Custom day override');
  else srcParts.push(`Inherited from ${dowName || 'weekly'} schedule`);
  if (rhythm.season) srcParts.push(rhythm.season.name);

  nodes.push(el('div', { className: 'col gap-xs' },
    el('div', { className: 'plan-mode-row' },
      el('span', { className: 'kicker' }, 'Day Rhythm'),
      el('div', { className: 'seg-tabs', role: 'group', 'aria-label': `Day rhythm for ${dateKey}` },
        el('button', { type: 'button', className: 'seg-tab' + (mode === 'standard' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(mode === 'standard'), dataset: { planDayMode: 'standard', planDate: dateKey } }, 'Standard'),
        el('button', { type: 'button', className: 'seg-tab' + (mode === 'sprint' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(mode === 'sprint'), dataset: { planDayMode: 'sprint', planDate: dateKey } }, 'Sprint'),
        el('button', { type: 'button', className: 'seg-tab' + (mode === 'light' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(mode === 'light'), dataset: { planDayMode: 'light', planDate: dateKey } }, 'Light'),
        el('button', { type: 'button', className: 'seg-tab' + (mode === 'rest' ? ' is-active' : ''), disabled: readOnly, 'aria-pressed': String(mode === 'rest'), dataset: { planDayMode: 'rest', planDate: dateKey } }, 'Rest')
      )
    ),
    el('div', { className: 'between-wrap gap-xs' },
      el('p', { className: 'plan-mode-sub' }, srcParts.join(' · ')),
      hasExplicitOverride && el('button', { type: 'button', className: 'btn-link', disabled: readOnly, dataset: { planDayMode: 'reset', planDate: dateKey } }, 'Use Schedule')
    )
  ));

  if (showStudioBtn) {
    const ctx = buildDaylineRenderContext(dateKey, proj, state);
    nodes.push(el('div', { className: 'dl-ribbon-shell' },
      el('div', { className: 'dl-svg-scroll' },
        renderDaylineSvg({
          stateRef: state, dateKey, projection: proj, density: 'ribbon',
          interactive: !readOnly, selectedId: planUi.selectedBlockId, ...ctx
        })
      ),
      el('div', { className: 'dl-ribbon-foot' },
        el('span', { className: 'mono', dataset: { planRibbonNote: '1' } }, formatDayWindowSpan(ctx.win.startMin, ctx.win.endMin)),
        el('span', null, readOnly ? 'Read-only' : 'Tap hour to plan · drag to move/resize')
      )
    ));
  }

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

  const nonResumeCues = proj.cues.filter((c) => c.kind !== 'resume');
  if (nonResumeCues.length > 0) {
    nodes.push(el('div', { className: 'plan-sub-sec' },
      el('span', { className: 'kicker' }, 'Goal Horizon Markers'),
      el('div', { className: 'plan-cue-list' },
        ...nonResumeCues.map((c) => {
          const prefix = c.kind === 'target' ? '◆ Target: ' : (c.edge === 'end' ? '▸ Phase ends: ' : '▸ Phase: ');
          return el('span', { className: 'plan-cue-pill', dataset: { accent: c.accentToken || 'sage' } }, `${prefix}${c.label}`);
        })
      )
    ));
  }

  nodes.push(el('div', { className: 'plan-sub-sec' },
    el('div', { className: 'between' },
      el('span', { className: 'kicker' }, `Calendar Events (${proj.events.length})`),
      el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planAddEvent: dateKey } }, '+ Event')
    ),
    el('div', { className: 'plan-inline-slot', dataset: { planSlot: 'event' } }),
    proj.events.length === 0
      ? el('p', { className: 'muted txt-xs m-0' }, 'No classes, exams, or travel events on this day.')
      : el('div', { className: 'col gap-xs' }, ...proj.events.map((evt) => {
          const g = evt.goalId ? findGoalById(evt.goalId) : null;
          const acc = g ? sanitizeAccentToken(g.accentToken, g.kind) : 'slate';
          return el('div', { className: 'plan-item-row', dataset: { accent: acc } },
            el('div', { className: 'min-w-0 flex-1' },
              el('div', { className: 'plan-item-title', title: evt.title }, evt.title),
              el('div', { className: 'plan-item-sub mono' }, `${getCalendarKindLabel(evt.kind)} · ${formatEventTimeSpan(evt)}${evt.recurrence ? ` · ↻ ${evt.recurrence.freq}` : ''}`)
            ),
            el('div', { className: 'row gap-xs' },
              evt.recurrence && el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planSkipOccEvt: evt.id, planSkipOccDate: evt.occurrenceDate || dateKey }, title: `Skip only ${evt.occurrenceDate || dateKey} in this series` }, 'Skip Day'),
              el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planEditEvent: evt.id } }, 'Edit'),
              el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planDeleteEvent: evt.id }, 'aria-label': `Remove event ${evt.title}` }, 'Remove')
            )
          );
        }))
  ));

  if (dateKey >= activeDateKey) {
    const ctxPk = buildDaylineRenderContext(dateKey, proj, state);
    const evSpans = getDaylineEventSpans(state, dateKey, proj);
    const pockets = computeOpenPockets(dateKey, proj.day, evSpans, ctxPk.win, {
      cutoffMin: sanitizeDayCutoff(state.dayCutoffMin),
      focusMin: state.focusMin,
      restMin: state.restMin,
      liveSeg: ctxPk.liveSeg,
      spillover: ctxPk.spillover,
      minStartMin: isToday ? Math.ceil(ctxPk.nowMin / 5) * 5 : ctxPk.win.startMin
    });
    if (pockets.length > 0) {
      nodes.push(el('div', { className: 'plan-sub-sec' },
        el('span', { className: 'kicker' }, `Open Focus Pockets (${pockets.length})`),
        el('div', { className: 'col gap-xs' }, ...pockets.slice(0, 4).map((pk) =>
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
  }

  nodes.push(el('div', { className: 'plan-sub-sec' },
    el('div', { className: 'between' },
      el('span', { className: 'kicker' }, `Planned Focus Blocks (${plannedBlocks.length})`),
      el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planAddSketch: dateKey } }, '+ Plan Block')
    ),
    el('div', { className: 'plan-inline-slot', dataset: { planSlot: 'sketch' } }),
    plannedBlocks.length === 0
      ? el('p', { className: 'muted txt-xs m-0' }, 'No planned focus sketches yet.')
      : el('div', { className: 'col gap-xs' }, ...plannedBlocks.map((blk) => {
          const labels = resolveBlockLabels(blk);
          const headline = blk.intent || labels.domainName;
          const isSel = planUi.selectedBlockId === blk.id;
          const isBead = blk.state === 'bead';
          return el('div', { className: 'plan-item-row' + (isSel ? ' is-selected' : ''), dataset: { accent: labels.accentToken } },
            el('div', { className: 'min-w-0 flex-1' },
              el('div', { className: 'plan-item-title', title: headline }, isBead ? `○ ${headline}` : headline),
              el('div', { className: 'plan-item-sub mono' }, isBead
                ? `Unscheduled · ${getBucketLabel(blk.bucket)} · ${blk.plannedMin}m · ${labels.goalName}`
                : `${formatPlannedStartLabel(blk.plannedStartMin)} · ${blk.plannedMin}m · ${labels.goalName}`)
            ),
            (isToday && isBlockLiveActive(blk.id))
              ? el('span', { className: 'tag-pill tag-domain' }, 'Active')
              : el('div', { className: 'row gap-xs' },
                  isToday && el('button', { type: 'button', className: 'btn-sage-soft btn-xs', disabled: readOnly, dataset: { planLoadFocus: blk.id } }, 'Focus'),
                  isBead && el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planPinBlockId: blk.id, planDate: dateKey } }, 'Pin'),
                  el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planEditBlockId: blk.id, planDate: dateKey } }, 'Edit'),
                  el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planDelBlockId: blk.id, planDate: dateKey } }, 'Remove')
                )
          );
        }))
  ));

  if (isPastOrToday || proj.inscribedBlocks.length > 0) {
    nodes.push(el('div', { className: 'plan-sub-sec' },
      el('div', { className: 'between' },
        el('span', { className: 'kicker' }, `Completed Blocks (${proj.inscribedBlocks.length})`),
        isPastOrToday && el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { planLogDate: dateKey }, title: `Log an offline focus session on ${dateKey}` }, '+ Log')
      ),
      proj.inscribedBlocks.length === 0
        ? el('p', { className: 'muted txt-xs m-0' }, 'No completed blocks logged on this day.')
        : el('div', { className: 'plan-completed-list col gap-xs' }, ...proj.inscribedBlocks.map((blk, idx) => {
        const labels = resolveBlockLabels(blk);
        const headline = blk.intent || labels.domainName;
        const isSel = planUi.selectedBlockId === blk.id;
        const rowKey = `${dateKey}:${blk.id}`;
        const armed = focusUi.confirmDeleteSessionKey === rowKey;
        return el('div', { className: 'plan-item-row' + (isSel ? ' is-selected plan-item-row-col' : ''), dataset: { accent: labels.accentToken } },
          el('div', { className: 'between gap-xs flex-1 min-w-0' },
            el('div', { className: 'min-w-0 flex-1' },
              el('div', { className: 'plan-item-title', title: headline }, headline),
              el('div', { className: 'plan-item-sub mono' }, `${formatTimeFromTs(blk.startAt || blk.endAt)} · ${labels.goalName} · ${labels.domainName}${isValidRating(blk.rating) ? ` · ${blk.rating}/5` : ''}`)
            ),
            el('span', { className: 'mono txt-xs fw-600' }, `${blk.actualMin}m`)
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
      }))
    ));
  }

  if ((proj.restBlocks || []).length > 0) {
    nodes.push(el('div', { className: 'plan-sub-sec' },
      el('span', { className: 'kicker' }, `Screen-Free Rest (${proj.restBlocks.length})`),
      el('div', { className: 'col gap-xs' }, ...proj.restBlocks.map((rBlk) => {
        const restTitle = rBlk.intent || 'Screen-free rest';
        const isSel = planUi.selectedBlockId === rBlk.id;
        return el('div', { className: 'plan-item-row' + (isSel ? ' is-selected' : ''), dataset: { accent: 'sage' } },
          el('div', { className: 'min-w-0 flex-1' },
            el('div', { className: 'plan-item-title', title: restTitle }, restTitle),
            el('div', { className: 'plan-item-sub mono' }, `${formatTimeFromTs(rBlk.startAt || rBlk.endAt)} · ${rBlk.actualMin}m rest`)
          ),
          el('button', {
            type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly,
            dataset: { planDelRestId: rBlk.id, planDate: dateKey },
            'aria-label': `Remove ${rBlk.actualMin}m ${restTitle} rest spacer`
          }, 'Remove')
        );
      }))
    ));
  }

  if (isPastOrToday) {
    const hasDiary = Boolean(state.notes[diaryNoteKey(dateKey)]?.body?.trim());
    nodes.push(el('div', { className: 'plan-sub-sec' },
      el('div', { className: 'between' },
        el('span', { className: 'kicker' }, '1-Line Day Review'),
        el('button', {
          type: 'button',
          className: (hasDiary ? 'btn-sage-soft' : 'btn-ghost') + ' btn-xs',
          dataset: { planOpenDiary: dateKey },
          title: hasDiary ? `Open saved diary entry for ${dateKey}` : `Write a longer diary entry for ${dateKey}`
        }, hasDiary ? 'Diary · ●' : 'Open Diary')
      ),
      el('div', { className: 'row gap-xs' },
        el('input', {
          type: 'text', className: 'text-field input-compact flex-1',
          maxLength: 300, readOnly, value: proj.day.review || '',
          'aria-label': `1-Line Day Review for ${dateKey}`,
          dataset: { planReviewDate: dateKey },
          placeholder: 'Add or update a 1-line reflection for this day…'
        }),
        el('button', { type: 'button', className: 'btn-sage-soft btn-xs', disabled: readOnly, dataset: { planSaveReview: dateKey } }, 'Save')
      )
    ));
  }
  return nodes;
}

function indexMarkersByDate(startIso, endIso) {
  const map = new Map();
  for (const m of getGoalPhaseHorizonMarkers(state, startIso, endIso)) {
    if (!map.has(m.dateKey)) map.set(m.dateKey, []);
    map.get(m.dateKey).push(m);
  }
  return map;
}

function renderPlanMonthView(cursorKey, selectedKey, todayKey) {
  const cells = getMonthGridDates(cursorKey);
  const startIso = cells[0].dateKey;
  const endIso = cells[cells.length - 1].dateKey;
  const markersByDate = indexMarkersByDate(startIso, endIso);
  const eventsByDate = indexCalendarEventsByDate(state, startIso, endIso);

  const monthSeasons = (state.seasons || []).filter((sn) => sn && sn.endDate >= startIso && sn.startDate <= endIso);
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

  byId('plan-month-grid').replaceChildren(...cells.map((c) => {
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

    const cls = 'plan-cell'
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
        el('span', { className: 'plan-cell-num mono' }, String(c.dayNum)),
        glyph && el('span', { className: 'plan-cell-glyph mono', 'aria-hidden': 'true' }, glyph)
      ),
      el('span', { className: 'plan-cell-mid mono' }, midParts.join(' · ') || ' '),
      el('div', { className: 'plan-cell-dots', 'aria-hidden': 'true' },
        ...accents.map((tok) => el('span', { className: 'plan-dot', dataset: { accent: tok } })),
        (evCnt > 0 || dayMarkers.length > 0) && el('span', { className: 'plan-marker-chip', dataset: { accent: dayMarkers[0]?.accentToken || 'slate' } }, '◆')
      )
    );
  }));
  byId('plan-month-inspector').replaceChildren(...buildPlanDayPanel(selectedKey, true));
}

function renderPlanWeekView(cursorKey, selectedKey, todayKey) {
  const wkDates = getWeekDates(cursorKey);
  const markersByDate = indexMarkersByDate(wkDates[0], wkDates[6]);
  const eventsByDate = indexCalendarEventsByDate(state, wkDates[0], wkDates[6]);
  const readOnly = storage.getMode() === 'readonly';
  byId('plan-week-view').replaceChildren(...wkDates.map((dk) => {
    const proj = getDayProjection(state, dk, { events: eventsByDate.get(dk) || [], cues: markersByDate.get(dk) || [] });
    const ctx = buildDaylineRenderContext(dk, proj, state);
    const sum = proj.summary;
    const floor = proj.floor;
    const mode = proj.dayMode;
    const plannedCnt = proj.plannedBlocks.length;
    const isRest = proj.isZeroRest;
    const modeTag = isRest ? 'Rest Day' : (proj.rhythm.isPinned ? 'Pinned' : (mode === 'light' ? 'Light' : (mode === 'sprint' ? 'Sprint' : '')));
    const subBits = [isRest ? 'Rest Day' : (floor === 0 ? `${DAY_MODE_META[mode]?.label || 'Light'} (0 floor)` : `${formatFloorRatio(proj.floorDone, floor, proj.floorUnit)} floor`)];
    if (modeTag && !isRest && floor > 0) subBits.push(modeTag);
    if (proj.floorUnit !== 'minutes' || isRest) subBits.push(sum.focusMinutes > 0 ? formatDurationCompact(sum.focusMinutes) : '0m');
    if (plannedCnt > 0) subBits.push(`${plannedCnt} planned`);
    if (proj.events.length > 0) subBits.push(`${proj.events.length} ${proj.events.length === 1 ? 'event' : 'events'}`);
    return el('div', {
      className: 'plan-week-row' + (dk === todayKey ? ' is-today' : '') + (dk === selectedKey ? ' is-selected' : ''),
      dataset: { planWeekDate: dk }
    },
      el('button', {
        type: 'button',
        className: 'plan-week-head-btn',
        dataset: { planOpenStudio: dk },
        'aria-label': `Open Day Studio for ${formatDateNice(dk, true)}`
      },
        el('div', { className: 'plan-week-date-row' },
          el('span', { className: 'plan-week-date' }, formatDateNice(dk, true)),
          planUi.stampMode
            ? el('span', { className: 'plan-week-stamp-btn is-active' }, `Stamp ${DAY_MODE_META[planUi.stampMode]?.short || 'Sched'}`)
            : el('span', { className: 'plan-week-arrow', 'aria-hidden': 'true' }, '↗')
        ),
        el('span', { className: 'plan-week-sub mono', dataset: { planWeekSub: '1' } }, subBits.join(' · ')),
        proj.cues.length > 0 && el('div', { className: 'plan-cue-list' },
          ...proj.cues.slice(0, 3).map((c) => {
            const pfx = c.kind === 'target' ? '◆ ' : (c.kind === 'resume' ? '↻ ' : '▸ ');
            return el('span', { className: 'plan-cue-pill', dataset: { accent: c.accentToken || 'sage' } }, `${pfx}${c.label}`);
          })
        )
      ),
      el('div', { className: 'dl-svg-scroll' },
        renderDaylineSvg({
          stateRef: state, dateKey: dk, projection: proj, density: 'ribbon',
          interactive: !readOnly, selectedId: dk === selectedKey ? planUi.selectedBlockId : null, ...ctx
        })
      )
    );
  }));
}

function renderPlanDayStudio(selectedKey) {
  const proj = getDayProjection(state, selectedKey);
  const ctx = buildDaylineRenderContext(selectedKey, proj, state);
  const cut = sanitizeDayCutoff(state.dayCutoffMin);
  const floorMin = Math.min(cut, ctx.win.startMin);
  const maxEnd = 1440 + cut;
  const win = {
    startMin: Math.max(floorMin, ctx.win.startMin - (planUi.studioPadBeforeMin || 0)),
    endMin: Math.min(maxEnd, ctx.win.endMin + (planUi.studioPadAfterMin || 0))
  };
  byId('plan-studio-title').textContent = `Day Studio · ${formatDateNice(selectedKey, true)}`;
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

  byId('plan-studio-host').replaceChildren(
    renderDaylineSvg({
      stateRef: state, dateKey: selectedKey, projection: proj, density: 'studio',
      interactive: storage.getMode() !== 'readonly', selectedId: planUi.selectedBlockId,
      ...ctx, win
    })
  );
  byId('plan-day-inspector').replaceChildren(...buildPlanDayPanel(selectedKey, false));
}

function renderPlanHorizonView(cursorKey, todayKey) {
  const hz = getHorizonSpanRange(cursorKey, planUi.horizonMonths);
  const startDay = civilDayNumber(hz.startIso) ?? 0;
  const endDay = (civilDayNumber(hz.endIso) ?? startDay) + 1;
  const totalDays = Math.max(28, endDay - startDay);

  const openGoals = orderedGoalsList(state).filter((g) => !isGoalTerminal(g));
  const visibleSeasons = (state.seasons || []).filter((sn) => sn && sn.endDate >= hz.startIso && sn.startDate <= hz.endIso);
  const overlaps = detectHorizonDeadlineOverlaps(state, hz.startIso, hz.endIso, 14);

  byId('plan-horizon-summary').textContent = `${hz.monthsCount}m · ${openGoals.length} active/open · ${visibleSeasons.length} ${visibleSeasons.length === 1 ? 'season' : 'seasons'}`;
  const ovEl = byId('plan-horizon-overlaps');
  ovEl.hidden = overlaps.length === 0;
  if (overlaps.length > 0) {
    ovEl.textContent = overlaps.map((o) => `Deadline overlap: "${o.first.name}" (${formatDateNice(o.first.targetDate, false)}) and "${o.second.name}" (${formatDateNice(o.second.targetDate, false)}) are ${o.gapDays === 0 ? 'on the same day' : `${o.gapDays}d apart`}.`).join(' ');
  }

  const labelW = 148;
  const chartW = 612;
  const width = labelW + chartW + 12;
  const headH = 26;
  const rowH = 38;
  const totalRows = 1 + Math.max(1, openGoals.length);
  const height = headH + totalRows * rowH + 10;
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
  svg.append(svgEl('rect', { x: labelW, y: headH, width: chartW, height: height - headH - 6, rx: '6', class: 'hz-bg' }));

  for (const mo of hz.months) {
    const mx = toX(mo.firstIso);
    svg.append(svgEl('line', { x1: mx.toFixed(1), y1: headH, x2: mx.toFixed(1), y2: height - 6, class: 'hz-col-line' }));
    svg.append(svgEl('text', {
      x: (mx + 5).toFixed(1), y: '17', class: 'hz-month-lbl',
      role: 'button', tabindex: '0', 'data-hz-open-month': mo.firstIso,
      'aria-label': `Open Month view for ${mo.label}`
    }, mo.label));
  }

  // Row 0: Workspace Rhythm Seasons
  const sY = headH;
  svg.append(svgEl('text', { x: '6', y: (sY + 17).toFixed(1), class: 'hz-row-lbl' }, 'Rhythm Seasons'));
  svg.append(svgEl('text', { x: '6', y: (sY + 30).toFixed(1), class: 'hz-row-sub' }, visibleSeasons.length > 0 ? `${visibleSeasons.length} scheduled` : 'Default rhythm'));
  svg.append(svgEl('line', { x1: 0, y1: (sY + rowH).toFixed(1), x2: width - 12, y2: (sY + rowH).toFixed(1), class: 'hz-row-line' }));
  for (const sn of visibleSeasons) {
    const x1 = toX(sn.startDate < hz.startIso ? hz.startIso : sn.startDate);
    const x2 = toX(sn.endDate > hz.endIso ? dateKeyOffset(hz.endIso, 1) : dateKeyOffset(sn.endDate, 1));
    const sw = Math.max(10, x2 - x1);
    const u = sanitizeFloorUnit(sn.unit);
    const stdLbl = formatFloorValue(computeScheduledModeFloor(sn, u, 'standard'), u);
    const tip = `Season: ${sn.name} (${sn.startDate} → ${sn.endDate}) · Std ${stdLbl}`;
    svg.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': sn.startDate < hz.startIso ? hz.startIso : sn.startDate, 'aria-label': tip },
      svgEl('title', null, tip),
      svgEl('rect', { x: x1.toFixed(1), y: (sY + 7).toFixed(1), width: sw.toFixed(1), height: '24', rx: '4', class: 'hz-season-bar' }),
      truncateSvgLabel(sn.name, sw - 10) && svgEl('text', { x: (x1 + 5).toFixed(1), y: (sY + 22).toFixed(1), class: 'hz-season-lbl' }, truncateSvgLabel(sn.name, sw - 10))
    ));
  }

  // Rows 1..N: Goal & Track Arcs, Phases, Targets & Warm Pause Resume cues
  openGoals.forEach((g, idx) => {
    const ry = headH + (idx + 1) * rowH;
    const acc = sanitizeAccentToken(g.accentToken, g.kind);
    const statusLbl = getGoalStatusMeta(g.status).label;
    svg.append(svgEl('text', { x: '6', y: (ry + 17).toFixed(1), class: 'hz-row-lbl' }, truncateSvgLabel(g.name, labelW - 12)));
    svg.append(svgEl('text', { x: '6', y: (ry + 30).toFixed(1), class: 'hz-row-sub' }, `${statusLbl} · ${g.kind === 'track' ? 'Track' : 'Goal'}`));
    if (idx < openGoals.length - 1) {
      svg.append(svgEl('line', { x1: 0, y1: (ry + rowH).toFixed(1), x2: width - 12, y2: (ry + rowH).toFixed(1), class: 'hz-row-line' }));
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
      rowG.append(svgEl('rect', { x: x1.toFixed(1), y: (ry + 8).toFixed(1), width: aw.toFixed(1), height: '22', rx: '4', class: 'hz-arc-bar' }));
      rowG.append(svgEl('rect', { x: x1.toFixed(1), y: (ry + 8).toFixed(1), width: '3', height: '22', rx: '1.5', class: 'hz-arc-edge' }));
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
          svgEl('rect', { x: cx1.toFixed(1), y: (ry + 11).toFixed(1), width: cw.toFixed(1), height: '16', rx: '3', class: 'hz-phase-bar' + (cy.status === 'closed' ? ' is-closed' : '') }),
          cyLbl && svgEl('text', { x: (cx1 + 4).toFixed(1), y: (ry + 22).toFixed(1), class: 'hz-phase-lbl' }, cyLbl)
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
          svgEl('rect', { x: px1.toFixed(1), y: (ry + 11).toFixed(1), width: pw.toFixed(1), height: '16', rx: '3', class: 'hz-phase-bar' }),
          phLbl && svgEl('text', { x: (px1 + 4).toFixed(1), y: (ry + 22).toFixed(1), class: 'hz-phase-lbl' }, phLbl)
        ));
      }
    }

    if (g.targetDate && g.targetDate >= hz.startIso && g.targetDate <= hz.endIso) {
      const tx = toX(g.targetDate);
      const ty = ry + 19;
      const tTip = `Target: ${g.name} (${g.targetDate})`;
      rowG.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': g.targetDate, 'aria-label': tTip },
        svgEl('title', null, tTip),
        svgEl('polygon', { points: `${tx.toFixed(1)},${(ty - 6).toFixed(1)} ${(tx + 6).toFixed(1)},${ty.toFixed(1)} ${tx.toFixed(1)},${(ty + 6).toFixed(1)} ${(tx - 6).toFixed(1)},${ty.toFixed(1)}`, class: 'hz-target-diamond' })
      ));
    }

    if (g.status === 'paused' && g.pauseState?.resumeDate && g.pauseState.resumeDate >= hz.startIso && g.pauseState.resumeDate <= hz.endIso) {
      const rx = toX(g.pauseState.resumeDate);
      const rTip = `Resume cue: ${g.name} (${g.pauseState.resumeDate})${g.pauseState.note ? ` — ${g.pauseState.note}` : ''}`;
      rowG.append(svgEl('g', { class: 'hz-marker', role: 'button', tabindex: '0', 'data-hz-open-date': g.pauseState.resumeDate, 'aria-label': rTip },
        svgEl('title', null, rTip),
        svgEl('circle', { cx: rx.toFixed(1), cy: (ry + 19).toFixed(1), r: '5', class: 'hz-resume-dot' })
      ));
    }
    svg.append(rowG);
  });

  if (todayKey >= hz.startIso && todayKey <= hz.endIso) {
    const nx = toX(todayKey);
    svg.append(svgEl('line', { x1: nx.toFixed(1), y1: headH - 2, x2: nx.toFixed(1), y2: height - 4, class: 'hz-now-line' }));
  }

  byId('plan-horizon-host').replaceChildren(svg);
}

function parkPlanEditors() {
  const dock = byId('plan-editors-dock');
  const evtForm = byId('plan-event-editor');
  const skForm = byId('plan-sketch-editor');
  if (dock) {
    if (evtForm) dock.append(evtForm);
    if (skForm) dock.append(skForm);
  }
}

function mountPlanEditorInActivePanel(formEl, slotKey, isOpen) {
  const dock = byId('plan-editors-dock');
  if (!formEl) return;
  if (!isOpen) {
    if (dock) dock.append(formEl);
    return;
  }
  const panelId = planUi.mode === 'day' ? 'plan-day-inspector' : (planUi.mode === 'month' ? 'plan-month-inspector' : null);
  const slot = panelId ? byId(panelId)?.querySelector?.(`[data-plan-slot="${slotKey}"]`) : null;
  if (slot) slot.append(formEl);
  else if (dock) dock.append(formEl);
}

function renderPlanEditors(selectedKey) {
  const readOnly = storage.getMode() === 'readonly';
  const evtForm = byId('plan-event-editor');
  mountPlanEditorInActivePanel(evtForm, 'event', planUi.eventFormOpen);
  evtForm.hidden = !planUi.eventFormOpen;
  if (planUi.eventFormOpen) {
    const isEdit = Boolean(planUi.editingEventId);
    byId('plan-evt-form-title').textContent = isEdit ? 'Edit Calendar Event' : 'Add Calendar Event';
    byId('btn-plan-evt-save').textContent = isEdit ? 'Save Event' : 'Add Event';
    byId('btn-plan-evt-save').disabled = readOnly;
    byId('plan-evt-title').readOnly = readOnly;
    byId('plan-evt-kind').disabled = readOnly;
    byId('plan-evt-start-date').disabled = readOnly;
    byId('plan-evt-end-date').disabled = readOnly;
    byId('plan-evt-allday').disabled = readOnly;
    byId('plan-evt-start-time').readOnly = readOnly;
    byId('plan-evt-end-time').readOnly = readOnly;
    byId('plan-evt-time-row').hidden = byId('plan-evt-allday').checked;
    const repVal = byId('plan-evt-repeat').value || 'none';
    const hasRep = repVal === 'daily' || repVal === 'weekly' || repVal === 'monthly';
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
    byId('plan-evt-meta').textContent = `Stored locally in Calendar (${Object.keys(state.calendar || {}).length}/${MAX_CALENDAR_EVENTS})`;
  }

  const skForm = byId('plan-sketch-editor');
  mountPlanEditorInActivePanel(skForm, 'sketch', planUi.sketchFormOpen);
  skForm.hidden = !planUi.sketchFormOpen;
  if (planUi.sketchFormOpen) {
    const isEdit = Boolean(planUi.editingBlockId);
    const isBead = planUi.sketchDraftKind === 'bead';
    byId('plan-sk-form-title').textContent = isEdit
      ? `Edit Planned Block · ${formatDateNice(selectedKey, true)}`
      : `${isBead ? 'Add Unscheduled Item' : 'Sketch Planned Block'} · ${formatDateNice(selectedKey, true)}`;
    byId('btn-plan-sk-save').textContent = isEdit ? 'Save Changes' : (isBead ? 'Add Unscheduled' : 'Add Planned Block');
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
    byId('plan-sk-context').textContent = isEdit ? 'Adjust time, duration, or intent' : `Will use ${g.name} · ${d.name}`;
  }
}

function renderPlanView() {
  if (shellUi.activeView !== 'plan') return;
  shellUi.dirtyViews.delete('plan');

  const todayKey = activeDateKey;
  const selectedKey = getPlanSelectedKey();
  const cursorKey = getPlanCursorKey();
  const mode = (planUi.mode === 'week' || planUi.mode === 'day' || planUi.mode === 'horizon') ? planUi.mode : 'month';
  const readOnly = storage.getMode() === 'readonly';

  setActiveTab('btn-plan-month', mode === 'month');
  setActiveTab('btn-plan-week', mode === 'week');
  setActiveTab('btn-plan-day', mode === 'day');
  setActiveTab('btn-plan-horizon', mode === 'horizon');
  byId('plan-period-label').textContent = formatPlanPeriodTitle(mode, cursorKey);

  const showStampBar = mode === 'month' || mode === 'week';
  const icsFeeds = getImportedIcsFeeds(state);
  const toolsOpen = Boolean(planUi.toolsOpen);
  byId('plan-tools-drawer').hidden = !toolsOpen;
  const toolsBtn = byId('btn-plan-tools');
  const hasToolsBadge = Boolean(planUi.stampMode || icsFeeds.length > 0);
  toolsBtn.classList.toggle('is-on', toolsOpen || Boolean(planUi.stampMode));
  toolsBtn.setAttribute('aria-expanded', String(toolsOpen));
  toolsBtn.textContent = planUi.stampMode
    ? `Stamp: ${DAY_MODE_META[planUi.stampMode]?.short || 'Sched'} ${toolsOpen ? '▴' : '▾'}`
    : (icsFeeds.length > 0 ? `Tools · ${icsFeeds.length} ${toolsOpen ? '▴' : '▾'}` : `Tools ${toolsOpen ? '▴' : '▾'}`);
  if (hasToolsBadge) toolsBtn.title = 'Day Mode stamp bar and .ics feeds';

  byId('plan-stamp-bar').hidden = !showStampBar;
  if (showStampBar) {
    byId('plan-stamp-bar').querySelectorAll('[data-plan-stamp-pick]').forEach((btn) => {
      const act = planUi.stampMode === btn.dataset.planStampPick;
      btn.classList.toggle('is-active', act);
      btn.setAttribute('aria-pressed', String(act));
      btn.disabled = readOnly;
    });
  }
  byId('plan-horizon-span-bar').hidden = mode !== 'horizon';
  if (mode === 'horizon') {
    for (const m of [3, 6, 12]) {
      setActiveTab(`btn-hz-span-${m}`, planUi.horizonMonths === m, 'aria-pressed');
    }
  }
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

  byId('plan-month-view').hidden = mode !== 'month';
  byId('plan-week-view').hidden = mode !== 'week';
  byId('plan-day-view').hidden = mode !== 'day';
  byId('plan-horizon-view').hidden = mode !== 'horizon';

  parkPlanEditors();
  if (mode === 'month') renderPlanMonthView(cursorKey, selectedKey, todayKey);
  else if (mode === 'week') renderPlanWeekView(cursorKey, selectedKey, todayKey);
  else if (mode === 'horizon') renderPlanHorizonView(cursorKey, todayKey);
  else renderPlanDayStudio(selectedKey);

  renderPlanEditors(selectedKey);
  lastPlanPulseKey = buildDaylinePulseKey(Date.now());
  if (storage.getMode() === 'idb' && !storage.isNotesHydrated()) {
    void storage.ensureNotesHydrated();
  }
}
