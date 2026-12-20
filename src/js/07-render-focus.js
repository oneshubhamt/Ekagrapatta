/* =========================================================================
 * 5. RENDERERS (TARGETED 250ms TICK VS. DISCRETE STATE RENDER)
 * ========================================================================= */
function syncLivePill(id, show, label) {
  const pill = byId(id);
  pill.hidden = !show;
  if (show) {
    pill.classList.toggle('is-paused', !timer.running);
    pill.textContent = label;
  }
}

let lastRenderedClock = '';
let lastRenderedTitle = '';

function renderClockTick() {
  const clockStr = formatClock(timer.remainingSec);
  const pct = timer.totalSec > 0 ? Math.min(100, Math.max(0, ((timer.totalSec - timer.remainingSec) / timer.totalSec) * 100)) : 0;
  const isActiveTimer = timer.running || !isTimerIdle();
  const phaseWord = timer.phase === 'focus' ? 'Focus' : 'Rest';
  const compactLive = `${phaseWord}${timer.running ? '' : ' paused'} · ${clockStr}`;

  if (timer.phase === 'focus') {
    const disp = byId('clock-display');
    if (disp.textContent !== clockStr) disp.textContent = clockStr;
    const fill = byId('progress-fill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('is-recovery', timer.isRecoverySprint);
  } else {
    const disp = byId('rest-clock-display');
    if (disp.textContent !== clockStr) disp.textContent = clockStr;
    byId('rest-progress-fill').style.width = `${pct}%`;
  }

  syncLivePill('notes-live-pill', !byId('notes-drawer').hidden && isActiveTimer, compactLive);
  syncLivePill('rest-menu-live-pill', !byId('rest-menu-modal').hidden && isActiveTimer, compactLive);
  syncLivePill('insights-live-pill', viewUi.activeView === 'insights' && isActiveTimer, compactLive);

  const nextTitle = timer.running
    ? `${clockStr} · ${phaseWord} — Ekagra Patta`
    : 'Ekagra Patta';
  if (lastRenderedTitle !== nextTitle || lastRenderedClock !== clockStr) {
    document.title = nextTitle;
    lastRenderedTitle = nextTitle;
    lastRenderedClock = clockStr;
  }
}

function renderStageChrome() {
  const isFocus = timer.phase === 'focus';
  const goal = getActiveGoal();
  const dom = getActiveDomain();

  const stage = byId('session-stage');
  stage.classList.toggle('is-rest-mode', !isFocus);
  stage.classList.toggle('is-recovery-mode', isFocus && timer.isRecoverySprint);

  setActiveTab('tab-focus', isFocus);
  setActiveTab('tab-rest', !isFocus);

  byId('btn-back-to-focus').hidden = isFocus;
  byId('btn-rest-menu').hidden = !isFocus;
  byId('view-focus').hidden = !isFocus;
  byId('view-rest').hidden = isFocus;

  const hero = byId('focus-hero-canvas');
  hero.classList.toggle('is-running', isFocus && timer.running && !timer.isRecoverySprint);
  hero.classList.toggle('is-recovery', isFocus && timer.isRecoverySprint);
  const phaseDot = byId('phase-dot');
  phaseDot.classList.toggle('is-warn', timer.isRecoverySprint);
  phaseDot.classList.toggle('is-track', !timer.isRecoverySprint && goal.kind === 'track');

  const vc = getVoiceCopy(state.voice);
  const days = goal.targetDate ? daysUntil(goal.targetDate) : null;
  byId('phase-label').textContent = timer.isRecoverySprint
    ? vc.phaseRec(goal.name)
    : `${goal.name} · ${dom.name}${days !== null && days > 0 ? ` · ${days}d` : ''}`;
  syncPosturePill();

  const idle = isTimerIdle();
  const showNudges = isFocus && idle && !timer.isRecoverySprint;
  const minusBtn = byId('btn-nudge-minus');
  const plusBtn = byId('btn-nudge-plus');
  minusBtn.hidden = plusBtn.hidden = !showNudges;
  if (showNudges) {
    const mStep = state.focusMin > 10 ? 5 : 1;
    const pStep = state.focusMin >= 10 ? 5 : 1;
    minusBtn.textContent = `−${mStep}m`;
    minusBtn.title = `Subtract ${mStep} focus ${mStep === 1 ? 'minute' : 'minutes'}`;
    minusBtn.disabled = state.focusMin <= 1;
    plusBtn.textContent = `+${pStep}m`;
    plusBtn.title = `Add ${pStep} focus ${pStep === 1 ? 'minute' : 'minutes'}`;
    plusBtn.disabled = state.focusMin >= 180;
  }
  byId('btn-reset').hidden = isFocus && idle && !timer.isRecoverySprint;
  byId('btn-rest-reset').hidden = !isFocus && idle;
  byId('status-line').textContent = timer.statusMsg;

  const startBtn = byId('btn-start-pause');
  startBtn.textContent = (isFocus && timer.running) ? 'Pause' : (idle ? 'Start Focus' : 'Resume Focus');
  startBtn.className = ((isFocus && timer.running) ? 'btn-ink' : (timer.isRecoverySprint ? 'btn-terra' : 'btn-sage')) + ' btn-start';

  const restBtn = byId('btn-rest-start-pause');
  restBtn.textContent = (!isFocus && timer.running) ? 'Pause' : (idle ? 'Start Rest' : 'Resume Rest');
  restBtn.className = ((!isFocus && timer.running) ? 'btn-ink' : 'btn-sage') + ' btn-sm';

  renderDurationNote();
}

function syncPosturePill() {
  const mods = getRailModules(state);
  const vc = getVoiceCopy(state.voice);
  const focusActive = viewUi.focusMode && viewUi.activeView === 'focus';
  const showPill = mods.posture && (!isRailExpanded(state) || focusActive);
  byId('btn-posture-pill').hidden = !showPill;
  byId('posture-live-text').textContent = state.posture === 'standing' ? vc.postureStandingLive : vc.postureSeatedLive;
}

function renderFocusMode() {
  const active = viewUi.focusMode && viewUi.activeView === 'focus';
  document.body.classList.toggle('is-focus-mode', active);
  const btn = byId('btn-focus-mode');
  btn.classList.toggle('is-on', active);
  btn.setAttribute('aria-pressed', String(active));
  const lbl = active ? 'Exit Focus Mode (F or Esc)' : 'Distraction-Free Focus Mode (F)';
  btn.title = lbl;
  btn.setAttribute('aria-label', lbl);
  byId('focus-mode-label').textContent = active ? 'Exit Focus' : 'Focus Mode';
  syncPosturePill();
}

function buildRatingPills(selected, datasetKey, extraDataset = {}) {
  return [1, 2, 3, 4, 5].map((n) => {
    const isSel = selected === n;
    return el('button', {
      type: 'button',
      className: 'rating-pill' + (isSel ? ' is-active' : ''),
      dataset: { [datasetKey]: String(n), ...extraDataset },
      'aria-pressed': String(isSel),
      title: isSel ? `Rated ${n}/5 (tap to clear)` : `Rate focus quality ${n} of 5`
    }, String(n));
  });
}

function renderDurationNote() {
  byId('duration-note').textContent = (isTimerIdle() && !timer.isRecoverySprint)
    ? 'Updates timer immediately'
    : 'Mid-session: applies to next block (or hit Reset)';
}

function renderDurations() {
  byId('intervals-summary').textContent = `${state.focusMin} / ${state.restMin}m`;
  byId('interval-drawer').hidden = !timer.intervalsOpen;
  byId('btn-toggle-intervals').classList.toggle('is-open', timer.intervalsOpen);
  byId('btn-toggle-intervals').setAttribute('aria-expanded', String(timer.intervalsOpen));
  byId('intervals-caret').textContent = timer.intervalsOpen ? '▴' : '▾';

  const fIn = byId('input-focus-min');
  const rIn = byId('input-rest-min');
  if (document.activeElement !== fIn) fIn.value = String(state.focusMin);
  if (document.activeElement !== rIn) rIn.value = String(state.restMin);
  byId('chk-auto-rest').checked = state.autoRest;

  const matched = PRESETS.find((p) => p.focus === state.focusMin && p.rest === state.restMin);
  const presetLabel = (p) => (state.voice === 'direct' && p.directLabel) ? p.directLabel : p.label;
  byId('preset-status').textContent = matched ? presetLabel(matched) : `Custom · ${state.focusMin}m focus / ${state.restMin}m rest`;

  byId('preset-strip').replaceChildren(...PRESETS.map((p) =>
    el('button', {
      type: 'button',
      className: 'preset-btn' + (matched && matched.id === p.id ? ' is-active' : ''),
      dataset: { presetFocus: String(p.focus), presetRest: String(p.rest) }
    }, presetLabel(p))
  ));
  renderDurationNote();
}

function getRestCopyHelpers() {
  const vc = getVoiceCopy(state.voice);
  const isDir = state.voice === 'direct';
  const minWord = state.restMin === 1 ? '1 quiet minute' : `${state.restMin} quiet minutes`;
  return {
    cueText: vc.restCue(minWord),
    restTitle: (a) => (isDir && a.directTitle) ? a.directTitle : a.title,
    restDesc: (a) => (isDir && a.directDesc) ? a.directDesc : a.desc
  };
}

function buildRestOptionButtons(selectedLabel = 'Active Pick') {
  const { restTitle, restDesc } = getRestCopyHelpers();
  return REST_ACTIVITIES.map((act, idx) => {
    const sel = idx === timer.selectedRestIdx;
    return el('button', {
      type: 'button',
      className: 'rest-opt-btn between' + (sel ? ' is-selected' : ''),
      dataset: { restIdx: String(idx) },
      'aria-pressed': String(sel)
    },
      el('span', { className: 'rest-opt-main col' },
        el('span', { className: 'rest-opt-title' }, `${idx + 1}. ${restTitle(act)}`),
        !sel && el('span', { className: 'rest-opt-desc' }, restDesc(act))
      ),
      sel && el('span', { className: 'rest-opt-tag' }, selectedLabel)
    );
  });
}

function renderRestView() {
  const activeDom = getActiveDomain();
  byId('rest-takeaway-label').textContent = `Quick Takeaway → ${activeDom.name} Note`;
  const todayDay = getDayReadOnly(state, activeDateKey);
  const latest = todayDay.sessions[0] || null;
  const ratingRow = byId('rest-rating-row');
  ratingRow.hidden = !latest;
  if (latest) {
    byId('rest-rating-label').textContent = latest.rating
      ? `Last Block Focus · ${latest.rating}/5`
      : `Rate Last Block (${latest.minutes}m · Optional)`;
    byId('rest-rating-pills').replaceChildren(...buildRatingPills(latest.rating, 'restRating'));
  }
  const { cueText, restTitle, restDesc } = getRestCopyHelpers();
  byId('rest-cue-text').textContent = cueText;

  const picked = REST_ACTIVITIES[timer.selectedRestIdx] || REST_ACTIVITIES[0];
  byId('rest-featured-title').textContent = restTitle(picked);
  byId('rest-featured-desc').textContent = restDesc(picked);
  byId('chk-rest-done').checked = timer.restDone;
  byId('rest-featured-box').classList.toggle('is-done', timer.restDone);

  byId('rest-options-list').replaceChildren(...buildRestOptionButtons('Active Pick'));
  renderRestMenuModal();
}

function formatGoalCountdown(g) {
  if (!g.targetDate) return g.kind === 'track' ? 'Ongoing' : 'No Date';
  const days = daysUntil(g.targetDate);
  if (days === null) return 'No Date';
  return days > 0 ? `${days}d left` : days === 0 ? 'Today' : `${Math.abs(days)}d ago`;
}

function renderGoalStrip(scrollActiveIntoView = false) {
  const activeGoal = getActiveGoal();
  byId('goal-strip-heading').textContent = `${activeGoal.kind === 'track' ? 'Active Track' : 'Active Goal'} · One Primary Focus at a Time`;

  const visible = [
    activeGoal,
    ...state.goals.filter((g) => g.status === 'parked' && g.id !== activeGoal.id)
  ];

  const grid = byId('goal-cards-grid');
  grid.classList.toggle('is-single', visible.length === 1);
  let activeBtn = null;

  grid.replaceChildren(...visible.map((g) => {
    const active = g.id === activeGoal.id;
    const dateBit = g.targetDate ? formatDateNice(g.targetDate, false) : '';
    const subParts = [];
    if (dateBit) subParts.push(dateBit);
    if (g.tentative) subParts.push(g.tentative);
    subParts.push(active ? 'Active Focus' : 'Parked');

    const isTrack = g.kind === 'track';
    const kindWord = isTrack ? 'Track' : 'Goal';
    const btn = el('button', {
      type: 'button',
      className: 'goal-card col' + (isTrack ? ' is-track' : '') + (active ? ' is-active' : ''),
      dataset: { goalId: g.id },
      'aria-pressed': String(active),
      'aria-label': `${kindWord}: ${g.name} (${subParts.join(', ')})`,
      title: `${kindWord} · ${active ? 'Active Focus' : 'Click to set Active Focus'}`
    },
      el('div', { className: 'between' },
        el('h3', { className: 'goal-name', title: g.name }, g.name),
        el('span', { className: 'goal-countdown' }, formatGoalCountdown(g))
      ),
      el('div', { className: 'goal-sub between' },
        el('span', { className: 'goal-status', title: subParts.join(' · ') }, subParts.join(' · ')),
        isTrack && el('span', { className: 'goal-kind-tag', 'aria-hidden': 'true' }, 'Track')
      )
    );
    if (active) activeBtn = btn;
    return btn;
  }));

  if (scrollActiveIntoView && activeBtn) {
    activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  }
}

function renderDomainAndIntent() {
  const inp = byId('input-intent');
  inp.readOnly = storage.getMode() === 'readonly';
  if (document.activeElement !== inp) inp.value = state.intentText;

  const goal = getActiveGoal();
  const activeDom = getActiveDomain();
  const domains = getActiveDomains(goal);
  const showPosture = getRailModules(state).posture;

  byId('domain-chips').replaceChildren(...domains.map((d) => {
    const sel = d.id === activeDom.id;
    return el('button', {
      type: 'button',
      className: 'chip' + (sel ? ' is-active' : ''),
      dataset: { domainId: d.id },
      'aria-pressed': String(sel),
      title: showPosture ? `${d.name} (default: ${d.defaultPosture === 'standing' ? 'Standing' : 'Seated'})` : d.name
    }, d.name);
  }));

}

function renderFloorAndStats() {
  const day = getDayReadOnly(state, activeDateKey);
  const { blocks: done } = day;
  const floor = day.floor;
  const met = done >= floor;
  const todayDt = parseIsoDate(activeDateKey) || new Date();
  const todayDowKey = String(todayDt.getDay());
  const todayWd = WEEKDAYS.find((w) => w.key === todayDowKey);
  const wfMap = state.weekdayFloors || {};
  const overrideKeys = Object.keys(wfMap);
  const todayHasTpl = Number.isInteger(wfMap[todayDowKey]);

  byId('floor-label').textContent = `${done} / ${floor} Floor${todayHasTpl && todayWd ? ` (${todayWd.name})` : ''}`;
  const vc = getVoiceCopy(state.voice);
  const st = byId('floor-status');
  st.textContent = met ? vc.floorMet : vc.floorIdle;
  st.classList.toggle('txt-sage', met);
  st.classList.toggle('fw-600', met);

  const wfBtn = byId('btn-toggle-weekday-floors');
  wfBtn.classList.toggle('is-on', viewUi.weekdayFloorsOpen || overrideKeys.length > 0);
  wfBtn.setAttribute('aria-expanded', String(viewUi.weekdayFloorsOpen));
  wfBtn.textContent = overrideKeys.length > 0 ? `By Day · ${overrideKeys.length}` : 'By Day';

  const wfDrawer = byId('weekday-floor-drawer');
  wfDrawer.hidden = !viewUi.weekdayFloorsOpen;
  if (viewUi.weekdayFloorsOpen) {
    byId('wf-default-note').textContent = `Default: ${state.dailyFloor} blocks/day`;
    byId('btn-reset-weekday-floors').hidden = overrideKeys.length === 0;
    byId('weekday-floor-grid').replaceChildren(...WEEKDAYS.map((wd) => {
      const hasOverride = Number.isInteger(wfMap[wd.key]);
      const val = hasOverride ? wfMap[wd.key] : state.dailyFloor;
      const isToday = wd.key === todayDowKey;
      return el('div', {
        className: 'wf-cell col' + (hasOverride ? ' is-custom' : '') + (isToday ? ' is-today' : ''),
        title: `${wd.name}: ${val} blocks (${hasOverride ? 'custom weekday template' : 'uses default floor'})`
      },
        el('span', { className: 'wf-day' }, wd.short),
        el('div', { className: 'wf-ctrl row' },
          el('button', {
            type: 'button',
            className: 'wf-step',
            dataset: { wfDay: wd.key, wfDelta: '-1' },
            'aria-label': `Decrease ${wd.name} floor`
          }, '−'),
          el('span', { className: 'wf-val mono' }, String(val)),
          el('button', {
            type: 'button',
            className: 'wf-step',
            dataset: { wfDay: wd.key, wfDelta: '1' },
            'aria-label': `Increase ${wd.name} floor`
          }, '+')
        )
      );
    }));
  }

  const count = Math.max(floor, done);
  byId('floor-blocks').replaceChildren(...Array.from({ length: count }, (_, i) => {
    const filled = i < done;
    const bonus = i >= floor;
    return el('div', {
      className: 'floor-block' + (filled ? (bonus ? ' is-bonus' : ' is-filled') : ''),
      title: filled ? (bonus ? 'Bonus block' : 'Completed floor block') : 'Remaining floor block'
    });
  }));

  byId('metric-blocks').textContent = `${done} ${done === 1 ? 'block' : 'blocks'}`;
  byId('metric-mins').textContent = `${day.focusMinutes}m focused`;
  const standMetric = byId('metric-standing');
  standMetric.hidden = !getRailModules(state).posture;
  standMetric.textContent = `${day.standingBlocks} standing`;
}

function renderGuardrails() {
  const vc = getVoiceCopy(state.voice);
  const mods = getRailModules(state);
  const anyMod = mods.posture || mods.cues || mods.sleep;
  const expanded = isRailExpanded(state);
  const rules = getFrictionRules(state);
  const day = getDayReadOnly(state, activeDateKey);
  let doneCount = 0;

  byId('friction-list').replaceChildren(...rules.map((rule) => {
    const checked = Boolean(day.friction[rule.id]);
    if (checked) doneCount += 1;
    return el('li', { className: 'checklist-item' + (checked ? ' is-done' : '') },
      el('label', null,
        el('input', { type: 'checkbox', checked, dataset: { frictionId: rule.id } }),
        el('span', null, rule.text)
      )
    );
  }));
  const allLocked = rules.length > 0 && doneCount === rules.length;
  const fCount = byId('friction-count');
  fCount.textContent = `${doneCount}/${rules.length}`;
  fCount.classList.toggle('count-pill-sage', allLocked);
  byId('friction-meter-fill').style.width = `${rules.length > 0 ? Math.round((doneCount / rules.length) * 100) : 0}%`;
  byId('friction-locked-text').textContent = vc.cuesAllLocked(rules.length);
  byId('friction-locked-bar').hidden = !allLocked;
  const frictionListHidden = allLocked && !viewUi.frictionExpanded;
  byId('friction-list').hidden = frictionListHidden;
  const frictionToggleBtn = byId('btn-friction-toggle');
  frictionToggleBtn.textContent = viewUi.frictionExpanded ? 'Collapse' : 'Review';
  frictionToggleBtn.setAttribute('aria-expanded', String(!frictionListHidden));

  byId('nap-dot').classList.toggle('is-warn', !day.napFree);
  byId('nap-title').textContent = day.napFree ? vc.napFreeTitle : 'Daytime Nap Logged';
  byId('nap-sub').textContent = day.napFree ? vc.napFreeSub : vc.napTakenSub;
  byId('btn-toggle-nap').textContent = day.napFree ? vc.napBtnTake : vc.napBtnClear;
  byId('recovery-wins-val').textContent = String(day.recoveryWins);

  // Unified right panel state, Pattern A collapsed layout, and modular visibility
  byId('workspace-grid').classList.toggle('is-rail-collapsed', !expanded);
  byId('readiness-panel').classList.toggle('is-collapsed', !expanded);
  byId('rail-sub').hidden = !expanded;
  const summaryEl = byId('rail-summary');
  summaryEl.hidden = expanded;
  const parts = [];
  if (mods.posture) parts.push(state.posture === 'standing' ? 'Standing' : 'Seated');
  if (mods.cues) parts.push(vc.railCuesChip(doneCount, rules.length, allLocked));
  if (mods.sleep) parts.push(day.napFree ? vc.railNapFreeChip : vc.railNapTakenChip);
  if (day.recoveryWins > 0) parts.push(vc.insKpiWinEmpty(day.recoveryWins));
  if (parts.length === 0) parts.push(vc.railQuickChip);
  summaryEl.textContent = parts.join(' · ');

  const toggleBtn = byId('btn-rail-toggle');
  toggleBtn.hidden = !anyMod;
  toggleBtn.setAttribute('aria-expanded', String(expanded));
  toggleBtn.title = expanded ? 'Collapse panel (persists across reloads)' : 'Expand panel (persists across reloads)';
  byId('lbl-rail-toggle').textContent = expanded ? 'Hide' : 'Expand';
  byId('rail-toggle-caret').textContent = expanded ? '▴' : '▾';

  const seated = state.posture === 'seated';
  setActiveTab('btn-posture-seated', seated, 'aria-pressed');
  setActiveTab('btn-posture-standing', !seated, 'aria-pressed');

  const bodyEl = byId('rail-body');
  bodyEl.hidden = !expanded;
  byId('rail-sec-posture').hidden = !mods.posture;
  byId('rail-sec-cues').hidden = !mods.cues;
  byId('rail-sec-sleep').hidden = !mods.sleep;
  bodyEl.classList.toggle('has-two-col', mods.cues && (mods.posture || mods.sleep));

  syncPosturePill();
}

function renderSessionLog() {
  const day = getDayReadOnly(state, activeDateKey);
  byId('today-date-label').textContent = formatDateNice(activeDateKey, true);
  byId('today-mins-pill').textContent = `${day.focusMinutes} min focused`;

  const revInp = byId('input-day-review');
  revInp.readOnly = storage.getMode() === 'readonly';
  if (document.activeElement !== revInp) revInp.value = day.review || '';
  byId('day-review-status').textContent = day.review ? 'Saved' : '';

  if (day.sessions.length === 0) {
    byId('session-log-list').replaceChildren(
      el('div', { className: 'log-empty' },
        el('p', { className: 'm-0' }, 'No completed blocks yet today.'),
        el('p', { className: 'log-empty-sub' }, 'Start a block above or tap + Log to record an offline session.')
      )
    );
    return;
  }

  byId('session-log-list').replaceChildren(...day.sessions.map((s, idx) => {
    const labels = resolveSessionLabels(s);
    const gName = labels.goalName;
    const dName = labels.domainName;
    const isTrack = labels.liveGoal?.kind === 'track';
    const headline = s.intent || dName;
    const rowKey = `${activeDateKey}:${s.ts || 0}:${idx}`;
    const armed = viewUi.confirmDeleteSessionKey === rowKey;
    const ratingOpen = viewUi.ratingSessionKey === rowKey;
    const hasRating = isValidRating(s.rating);

    return el('div', { className: 'log-row col gap-xs' },
      el('div', { className: 'between' },
        el('div', { className: 'log-left' },
          el('p', { className: 'log-task', title: headline }, headline),
          el('div', { className: 'log-meta row-wrap' },
            s.time && el('span', { className: 'mono' }, s.time),
            s.time && el('span', null, '·'),
            el('span', { className: (isTrack ? 'txt-track' : 'txt-sage') + ' fw-600' }, gName),
            s.intent && el('span', { className: 'tag-pill tag-domain' }, dName),
            getRailModules(state).posture && el('span', { className: 'tag-pill' }, s.posture === 'standing' ? 'Standing' : 'Seated'),
            s.isManual && el('span', { className: 'tag-pill tag-manual' }, 'Manual'),
            s.isRecovery && el('span', { className: 'tag-pill tag-recovery' }, getVoiceCopy(state.voice).recPill)
          )
        ),
        el('div', { className: 'row gap-xs' },
          el('button', {
            type: 'button',
            className: 'btn-log-rate' + (hasRating ? ' is-rated' : ''),
            dataset: { rateSessionKey: rowKey },
            'aria-expanded': String(ratingOpen),
            'aria-controls': ratingOpen ? 'log-rate-bar-active' : null,
            title: hasRating ? `Focus quality ${s.rating}/5 — tap to change` : 'Rate focus quality (1–5)'
          }, hasRating ? `${s.rating}/5` : 'Rate'),
          el('span', { className: 'log-mins' }, `${s.minutes}m`),
          el('button', {
            type: 'button',
            className: armed ? 'btn-terra-soft btn-xs' : 'btn-log-del',
            dataset: { delSessionIdx: String(idx), delSessionKey: rowKey },
            'aria-label': armed ? `Confirm remove ${s.minutes}m ${headline} session` : `Remove ${s.minutes}m ${headline} session`,
            title: armed ? 'Tap again to remove this session' : 'Remove accidental session'
          }, armed ? 'Del?' : '×')
        )
      ),
      ratingOpen && el('div', { id: 'log-rate-bar-active', className: 'log-rate-bar between-wrap gap-xs' },
        el('span', { className: 'muted txt-xs' }, 'Focus quality (tap active to clear):'),
        el('div', { className: 'rating-pills row gap-xs', role: 'group', 'aria-label': `Rate ${headline} session 1 to 5` },
          ...buildRatingPills(s.rating, 'pickSessionRating', { sessionIdx: String(idx) })
        )
      )
    );
  }));
}

function renderLedger() {
  const days = buildLedgerDays(state, activeDateKey);
  const showSleep = getRailModules(state).sleep;
  let metCount = 0;

  byId('ledger-legend-u').hidden = !showSleep;
  byId('ledger-grid').replaceChildren(...days.map((d) => {
    if (d.floorMet) metCount += 1;
    return el('div', {
      className: 'ledger-col col' + (d.isToday ? ' is-today' : ''),
      title: `${d.key}: ${d.blocks}/${d.floor} blocks (${d.focusMinutes}m)`
    },
      el('span', { className: 'ledger-dow' }, d.dow),
      el('span', { className: 'ledger-num' }, String(d.dayNum)),
      el('div', { className: 'ledger-cell' + (d.floorMet ? ' is-met' : (d.hasActivity ? ' is-progress' : '')) }, `${d.blocks}/${d.floor}`),
      el('div', { className: 'ledger-flags row' },
        showSleep && d.napFree && el('span', { className: 'flag-u', title: 'Nap-free day' }, 'U'),
        d.recoveryWins > 0 && el('span', { className: 'flag-r', title: getVoiceCopy(state.voice).ledgerFlagTitle(d.recoveryWins) }, d.recoveryWins > 1 ? `R${d.recoveryWins}` : 'R')
      )
    );
  }));
  byId('ledger-summary').textContent = `${metCount}/7 floors`;
}
