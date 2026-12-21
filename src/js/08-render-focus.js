/* =========================================================================
 * 5. RENDERERS (TARGETED 250ms TICK VS. DISCRETE STATE RENDER)
 * ========================================================================= */
function syncLivePill(id, show, label) {
  const pill = byId(id);
  if (pill.hidden !== !show) pill.hidden = !show;
  if (show) {
    pill.classList.toggle('is-paused', !isTimerRunning());
    if (pill.textContent !== label) pill.textContent = label;
  }
}

let lastRenderedClock = '';
let lastRenderedTitle = '';
let lastRenderedFocusPct = '';
let lastRenderedRestPct = '';
let lastFocusDoneSig = '';

function syncFocusDoneButton(force = false) {
  const btn = byId('btn-focus-done');
  if (timer.phase !== 'focus' || isTimerIdle()) {
    if (!btn.hidden) btn.hidden = true;
    lastFocusDoneSig = 'hidden';
    return;
  }
  const now = Date.now();
  const ev = evaluateFocusFinish(getTimerElapsedSec(now), timer.targetSec);
  if (!ev.canLog) {
    if (!btn.hidden) btn.hidden = true;
    lastFocusDoneSig = 'hidden';
    return;
  }
  const pastTarget = getTimerRemainingSec(now) <= 0;
  const running = timer.status === 'running';
  const armed = running && timer.doneArmedUntil > now;
  let text = 'Done';
  let cls = 'btn-sec';
  let title = '';

  if (pastTarget) {
    text = `Done · ${ev.minutes}m`;
    cls = (isRecoveryMode() ? 'btn-terra' : 'btn-sage') + ' btn-start';
    title = `Finish focus block and log ${ev.minutes}m`;
  } else if (armed) {
    text = ev.isPartial ? `Log ${ev.minutes}m Partial?` : `Finish ${ev.minutes}m?`;
    cls = (ev.isPartial ? 'btn-terra-soft' : 'btn-sage-soft') + ' btn-sec';
    title = ev.isPartial
      ? `Tap again to log ${ev.minutes}m partial focus (does not count toward daily floor)`
      : `Tap again to finish and log ${ev.minutes}m full block`;
  } else if (running) {
    text = 'Done';
    cls = 'btn-sec';
    title = ev.isPartial
      ? `Finish early & log ${ev.minutes}m partial (tap twice to confirm)`
      : `Finish early & log ${ev.minutes}m full block (tap twice to confirm)`;
  } else {
    text = ev.isPartial ? `Done · ${ev.minutes}m Partial` : `Done · ${ev.minutes}m`;
    cls = ev.isPartial ? 'btn-sec' : 'btn-sage-soft btn-sec';
    title = ev.isPartial
      ? `Log ${ev.minutes}m partial focus (does not count toward daily floor)`
      : `Finish and log ${ev.minutes}m full focus block`;
  }

  const sig = `${text}|${cls}|${title}`;
  if (!force && sig === lastFocusDoneSig && !btn.hidden) return;
  lastFocusDoneSig = sig;
  btn.hidden = false;
  btn.textContent = text;
  btn.className = cls;
  btn.title = title;
}

function syncHorizonTicks(elId, mins) {
  const host = byId(elId);
  const cleanMins = Math.max(1, Math.round(Number(mins) || 5));
  const sig = String(cleanMins);
  if (host.dataset.mins === sig) return;
  host.dataset.mins = sig;
  const step = cleanMins <= 10 ? 1 : (cleanMins <= 60 ? 5 : (cleanMins <= 120 ? 10 : 15));
  const intervals = Math.min(12, Math.max(2, Math.round(cleanMins / step)));
  const mid = intervals % 2 === 0 ? intervals / 2 : -1;
  host.replaceChildren(...Array.from({ length: intervals + 1 }, (_, i) =>
    el('span', { className: 'horizon-tick' + (i === 0 || i === intervals || i === mid ? ' horizon-tick-major' : '') })
  ));
}

function renderClockNode(dispEl, clockStr, ticking) {
  if (dispEl.dataset.clock !== clockStr) {
    dispEl.dataset.clock = clockStr;
    const sep = clockStr.indexOf(':');
    if (sep >= 0) {
      dispEl.replaceChildren(
        clockStr.slice(0, sep),
        el('span', { className: 'clock-colon' }, ':'),
        clockStr.slice(sep + 1)
      );
    } else {
      dispEl.textContent = clockStr;
    }
  }
  dispEl.classList.toggle('is-ticking', ticking);
}

function renderClockTick() {
  const now = Date.now();
  const remSec = getTimerRemainingSec(now);
  const elapsedSec = getTimerElapsedSec(now);
  const clockStr = formatSignedClock(remSec);
  const pct = timer.targetSec > 0 ? Math.min(100, Math.max(0, (elapsedSec / timer.targetSec) * 100)) : 0;
  const pctStr = `${pct.toFixed(1)}%`;
  const running = isTimerRunning();
  const overtime = isTimerOvertime();
  const pastTarget = !isTimerIdle() && remSec <= 0;
  const isActiveTimer = running || !isTimerIdle();
  const phaseWord = timer.phase === 'focus' ? 'Focus' : 'Rest';
  const stateSuffix = running ? (overtime ? ' over' : '') : ' paused';
  const compactLive = `${phaseWord}${stateSuffix} · ${clockStr}`;
  const clockChanged = lastRenderedClock !== clockStr;

  if (timer.phase === 'focus') {
    const disp = byId('clock-display');
    renderClockNode(disp, clockStr, running);
    disp.classList.toggle('is-overtime', pastTarget);
    const fill = byId('progress-fill');
    if (lastRenderedFocusPct !== pctStr) {
      fill.style.width = pctStr;
      lastRenderedFocusPct = pctStr;
    }
    fill.classList.toggle('is-recovery', isRecoveryMode());
    fill.classList.toggle('is-active-fill', pct > 0 || !isTimerIdle());
    if (clockChanged || timer.doneArmedUntil > 0) syncFocusDoneButton(false);
  } else {
    const disp = byId('rest-clock-display');
    renderClockNode(disp, clockStr, running);
    disp.classList.toggle('is-overtime', pastTarget);
    const rFill = byId('rest-progress-fill');
    if (lastRenderedRestPct !== pctStr) {
      rFill.style.width = pctStr;
      lastRenderedRestPct = pctStr;
    }
    rFill.classList.toggle('is-active-fill', pct > 0 || !isTimerIdle());
  }

  syncLivePill('notes-live-pill', !byId('notes-drawer').hidden && isActiveTimer, compactLive);
  syncLivePill('insights-live-pill', viewUi.activeView === 'insights' && isActiveTimer, compactLive);

  const nextTitle = running
    ? `${clockStr} · ${phaseWord} — Ekagra Patta`
    : 'Ekagra Patta';
  if (lastRenderedTitle !== nextTitle) {
    document.title = nextTitle;
    lastRenderedTitle = nextTitle;
  }
  if (clockChanged) lastRenderedClock = clockStr;
}

function renderStageChrome() {
  const isFocus = timer.phase === 'focus';
  const running = isTimerRunning();
  const overtime = isTimerOvertime();
  const idle = isTimerIdle();
  const rec = isRecoveryMode();
  const goal = getActiveGoal();
  const dom = getActiveDomain();

  const stage = byId('session-stage');
  stage.classList.toggle('is-rest-mode', !isFocus);
  stage.classList.toggle('is-recovery-mode', isFocus && rec);
  syncSessionVeil();

  const pastTarget = !idle && getTimerRemainingSec() <= 0;
  const isPaused = timer.status === 'paused';
  const stagePill = byId('stage-phase-pill');
  stagePill.classList.toggle('is-overtime', isFocus && pastTarget);
  stagePill.classList.toggle('is-rest-overtime', !isFocus && pastTarget);
  stagePill.classList.toggle('is-paused', isPaused);
  stagePill.classList.toggle('is-recovery', isFocus && rec && !pastTarget);
  const stageDot = byId('stage-phase-dot');
  stageDot.classList.toggle('is-warn', (isFocus && rec) || (!isFocus && pastTarget));
  stageDot.classList.toggle('is-track', isFocus && !rec && goal.kind === 'track' && !pastTarget);
  const baseStageLbl = isFocus ? (rec ? getVoiceCopy(state.voice).recPill : 'Focus') : 'Rest';
  byId('stage-phase-text').textContent = overtime
    ? `${baseStageLbl} · Overtime`
    : (pastTarget ? `${baseStageLbl} · Overtime (Paused)` : baseStageLbl);

  byId('btn-back-to-focus').hidden = isFocus || !idle;
  byId('btn-take-rest').hidden = !(isFocus && idle && !rec);
  byId('view-focus').hidden = !isFocus;
  byId('view-rest').hidden = isFocus;

  const phaseChanged = viewUi.lastStagePhase !== timer.phase;
  viewUi.lastStagePhase = timer.phase;
  const hero = byId('focus-hero-canvas');
  hero.classList.toggle('is-running', isFocus && timer.status === 'running' && !rec);
  hero.classList.toggle('is-overtime', isFocus && pastTarget);
  hero.classList.toggle('is-paused', isFocus && isPaused);
  hero.classList.toggle('is-recovery', isFocus && rec);
  const phaseDot = byId('phase-dot');
  phaseDot.classList.toggle('is-warn', rec);
  phaseDot.classList.toggle('is-track', !rec && goal.kind === 'track');

  const vc = getVoiceCopy(state.voice);
  const days = goal.targetDate ? daysUntil(goal.targetDate) : null;
  byId('phase-label').textContent = rec
    ? vc.phaseRec(goal.name)
    : `${goal.name} · ${dom.name}${days !== null && days > 0 ? ` · ${days}d` : ''}`;
  syncPosturePill();

  const readOnly = storage.getMode() === 'readonly';
  const showNudges = isFocus && idle && !rec;
  const minusBtn = byId('btn-nudge-minus');
  const plusBtn = byId('btn-nudge-plus');
  minusBtn.hidden = plusBtn.hidden = !showNudges;
  if (showNudges) {
    const mStep = getFocusStep(state.focusMin, -1);
    const pStep = getFocusStep(state.focusMin, 1);
    minusBtn.textContent = `−${mStep}m`;
    minusBtn.title = `Subtract ${mStep} focus ${mStep === 1 ? 'minute' : 'minutes'}`;
    minusBtn.disabled = readOnly || state.focusMin <= 1;
    plusBtn.textContent = `+${pStep}m`;
    plusBtn.title = `Add ${pStep} focus ${pStep === 1 ? 'minute' : 'minutes'}`;
    plusBtn.disabled = readOnly || state.focusMin >= 180;
  }

  const showRestNudges = !isFocus && idle;
  const rMinus = byId('btn-rest-nudge-minus');
  const rPlus = byId('btn-rest-nudge-plus');
  rMinus.hidden = rPlus.hidden = !showRestNudges;
  if (showRestNudges) {
    rMinus.disabled = readOnly || state.restMin <= 1;
    rPlus.disabled = readOnly || state.restMin >= 60;
  }

  byId('btn-reset').hidden = isFocus && ((idle && !rec) || overtime);
  byId('btn-rest-reset').hidden = !isFocus && (idle || overtime);
  const activeStatusEl = byId(isFocus ? 'status-line' : 'rest-status-line');
  if (activeStatusEl.textContent !== timer.statusMsg) activeStatusEl.textContent = timer.statusMsg;

  const startBtn = byId('btn-start-pause');
  if (isFocus && pastTarget) {
    startBtn.textContent = running ? 'Pause' : 'Resume Focus';
    startBtn.className = 'btn-sec';
  } else {
    startBtn.textContent = (isFocus && running) ? 'Pause' : (idle ? 'Start Focus' : 'Resume Focus');
    startBtn.className = ((isFocus && running) ? 'btn-ink' : (rec ? 'btn-terra' : 'btn-sage')) + ' btn-start';
  }
  syncFocusDoneButton(true);

  const restBar = byId('rest-clock-bar');
  restBar.classList.toggle('is-running', !isFocus && timer.status === 'running');
  restBar.classList.toggle('is-overtime', !isFocus && pastTarget);
  restBar.classList.toggle('is-paused', !isFocus && isPaused);
  byId('rest-phase-dot').classList.toggle('is-warn', !isFocus && pastTarget);
  byId('rest-clock-kicker').textContent = (!isFocus && pastTarget) ? 'Rest Target Reached' : 'Screen-Free Cool-Down';

  const restBtn = byId('btn-rest-start-pause');
  const restDoneBtn = byId('btn-rest-done');
  restDoneBtn.hidden = isFocus || idle;
  if (!isFocus && pastTarget) {
    restDoneBtn.textContent = 'Done · Back to Focus';
    restDoneBtn.className = 'btn-sage btn-start';
    restBtn.textContent = running ? 'Pause' : 'Resume Rest';
    restBtn.className = 'btn-sec';
  } else {
    restDoneBtn.textContent = 'Done Resting';
    restDoneBtn.className = 'btn-sage-soft btn-sec';
    restBtn.textContent = (!isFocus && running) ? 'Pause' : (idle ? 'Start Rest' : 'Resume Rest');
    restBtn.className = ((!isFocus && running) ? 'btn-ink' : 'btn-sage') + ' btn-start';
  }

  syncIntentPin();

  syncHorizonTicks('focus-horizon-ticks', isFocus ? getTargetMinutes() : state.focusMin);
  syncHorizonTicks('rest-horizon-ticks', !isFocus ? getTargetMinutes() : state.restMin);

  const skipMorph = viewUi.skipMorphOnce;
  viewUi.skipMorphOnce = false;
  if (phaseChanged && !skipMorph) {
    const activeHero = isFocus ? hero : restBar;
    const otherHero = isFocus ? restBar : hero;
    otherHero.classList.remove('is-morphing');
    activeHero.classList.remove('is-morphing');
    void activeHero.offsetWidth;
    activeHero.classList.add('is-morphing');
  } else if (phaseChanged) {
    hero.classList.remove('is-morphing');
    restBar.classList.remove('is-morphing');
  }

  renderDurationNote();
}

function syncSessionVeil() {
  const veilOn = isTimerRunning() && getDesignCraft(state).veil;
  byId('session-stage').classList.toggle('is-veiled', veilOn);
  document.body.classList.toggle('is-session-veiled', veilOn && viewUi.activeView === 'focus');
}

function syncIntentPin() {
  const txt = state.intentText.trim();
  const showPin = timer.phase === 'focus' && isTimerRunning() && getDesignCraft(state).veil && Boolean(txt);
  const pinEl = byId('focus-intent-pin');
  pinEl.hidden = !showPin;
  if (showPin) pinEl.textContent = txt;
  byId('focus-hero-canvas').classList.toggle('is-intent-pinned', showPin);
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
  const lbl = active ? 'Exit Zen (F or Esc)' : 'Zen mode (F)';
  btn.title = lbl;
  btn.setAttribute('aria-label', lbl);
  byId('focus-mode-label').textContent = active ? 'Exit Zen' : 'Zen';
  syncPosturePill();
  syncSessionVeil();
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
  byId('duration-note').textContent = (isTimerIdle() && !isRecoveryMode())
    ? 'Updates timer immediately'
    : 'Mid-session: applies to next block (or hit Reset)';
}

function renderDurations() {
  byId('intervals-summary').textContent = `${state.focusMin} / ${state.restMin}m`;
  byId('interval-drawer').hidden = !viewUi.intervalsOpen;
  byId('btn-toggle-intervals').classList.toggle('is-open', viewUi.intervalsOpen);
  byId('btn-toggle-intervals').setAttribute('aria-expanded', String(viewUi.intervalsOpen));
  byId('intervals-caret').textContent = viewUi.intervalsOpen ? '▴' : '▾';

  const readOnly = storage.getMode() === 'readonly';
  const fIn = byId('input-focus-min');
  const rIn = byId('input-rest-min');
  fIn.readOnly = readOnly;
  rIn.readOnly = readOnly;
  if (document.activeElement !== fIn) fIn.value = String(state.focusMin);
  if (document.activeElement !== rIn) rIn.value = String(state.restMin);
  byId('btn-focus-dec').disabled = state.focusMin <= 1;
  byId('btn-focus-inc').disabled = state.focusMin >= 180;
  byId('btn-rest-dec').disabled = state.restMin <= 1;
  byId('btn-rest-inc').disabled = state.restMin >= 60;
  const autoRestEl = byId('chk-auto-rest');
  autoRestEl.checked = state.autoRest;
  autoRestEl.disabled = readOnly;
  const isAutoEnd = sanitizeTimerEndBehavior(state.timerEndBehavior) === 'auto';
  setActiveTab('btn-end-overtime', !isAutoEnd, 'aria-pressed');
  setActiveTab('btn-end-auto', isAutoEnd, 'aria-pressed');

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

function buildRestDrawerRows(list, activeIdx) {
  return list.map((act, idx) => {
    const sel = idx === activeIdx;
    return el('button', {
      type: 'button',
      className: 'rest-row between' + (sel ? ' is-active' : ''),
      dataset: { restIdx: String(idx) },
      'aria-pressed': String(sel)
    },
      el('span', { className: 'row gap-sm min-w-0 flex-1' },
        el('span', { className: 'rest-row-num mono' }, String(idx + 1).padStart(2, '0')),
        el('span', { className: 'rest-row-title' }, act.title)
      ),
      sel && el('span', { className: 'dot', 'aria-hidden': 'true' })
    );
  });
}

function renderRestView() {
  const todayDay = getDayReadOnly(state, getRestRatingDayKey());
  const latest = todayDay.sessions[0] || null;
  const ratingRow = byId('rest-rating-row');
  const showRating = state.restRatingPrompt !== false && Boolean(latest);
  ratingRow.hidden = !showRating;
  if (showRating) {
    byId('rest-rating-label').textContent = latest.rating
      ? `Last ${latest.isPartial ? 'Session' : 'Block'} Focus · ${latest.rating}/5`
      : `Rate Last ${latest.isPartial ? 'Session' : 'Block'} (${latest.minutes}m${latest.isPartial ? ' Partial' : ''})`;
    byId('rest-rating-pills').replaceChildren(...buildRatingPills(latest.rating, 'restRating'));
  }

  const list = getRestActivities(state);
  const activeIdx = clampInt(timer.selectedRestIdx, 0, Math.max(0, list.length - 1), 0);
  const picked = list[activeIdx] || list[0];
  byId('rest-featured-title').textContent = picked.title;
  const descEl = byId('rest-featured-desc');
  descEl.textContent = picked.desc || '';
  descEl.hidden = !picked.desc;
  byId('chk-rest-done').checked = timer.restDone;
  byId('rest-featured-box').classList.toggle('is-done', timer.restDone);

  const canSwitch = list.length > 1;
  if (!canSwitch && viewUi.restListOpen) viewUi.restListOpen = false;
  const switchBtn = byId('btn-toggle-rest-list');
  switchBtn.disabled = !canSwitch;
  switchBtn.classList.toggle('is-on', viewUi.restListOpen);
  switchBtn.setAttribute('aria-expanded', String(viewUi.restListOpen));
  byId('rest-switch-label').textContent = `Switch (${list.length})`;
  byId('rest-switch-caret').textContent = viewUi.restListOpen ? '▴' : '▾';
  byId('btn-shuffle-rest').disabled = !canSwitch;

  const drawer = byId('rest-options-list');
  drawer.hidden = !viewUi.restListOpen;
  if (viewUi.restListOpen) {
    drawer.replaceChildren(...buildRestDrawerRows(list, activeIdx));
  }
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
  byId('btn-floor-dec').disabled = floor <= 1;
  byId('btn-floor-inc').disabled = floor >= 16;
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
            disabled: val <= 1,
            dataset: { wfDay: wd.key, wfDelta: '-1' },
            'aria-label': `Decrease ${wd.name} floor`
          }, '−'),
          el('span', { className: 'wf-val mono' }, String(val)),
          el('button', {
            type: 'button',
            className: 'wf-step',
            disabled: val >= 16,
            dataset: { wfDay: wd.key, wfDelta: '1' },
            'aria-label': `Increase ${wd.name} floor`
          }, '+')
        )
      );
    }));
  }

  const count = Math.max(floor, done);
  const igniteIdx = viewUi.igniteFloorIdx;
  viewUi.igniteFloorIdx = null;
  byId('floor-blocks').replaceChildren(...Array.from({ length: count }, (_, i) => {
    const filled = i < done;
    const bonus = i >= floor;
    const ignite = filled && igniteIdx === i;
    return el('div', {
      className: 'floor-block' + (filled ? (bonus ? ' is-bonus' : ' is-filled') : '') + (ignite ? ' is-igniting' : ''),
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
  const winsVal = byId('recovery-wins-val');
  winsVal.textContent = String(day.recoveryWins);
  winsVal.classList.toggle('is-earned', day.recoveryWins > 0);

  // Unified right panel state, Pattern A collapsed layout, and modular visibility
  byId('workspace-grid').classList.toggle('is-rail-collapsed', !expanded);
  byId('readiness-panel').classList.toggle('is-collapsed', !expanded);
  byId('wins-card-title').hidden = !expanded;
  byId('wins-meta').hidden = !expanded;
  const summaryEl = byId('rail-summary');
  summaryEl.hidden = expanded;
  const parts = [];
  if (mods.posture) parts.push(state.posture === 'standing' ? 'Standing' : 'Seated');
  if (day.recoveryWins > 0) parts.push(vc.insKpiWinEmpty(day.recoveryWins));
  if (mods.sleep) parts.push(day.napFree ? vc.railNapFreeChip : vc.railNapTakenChip);
  if (mods.cues) parts.push(vc.railCuesChip(doneCount, rules.length, allLocked));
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
  byId('rail-sec-posture').hidden = !expanded || !mods.posture;
  byId('rail-sec-sleep').hidden = !expanded || !mods.sleep;
  byId('rail-sec-cues').hidden = !expanded || !mods.cues;
  bodyEl.classList.toggle('has-two-col', expanded && mods.cues);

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
            s.isPartial && el('span', {
              className: 'tag-pill tag-partial',
              title: s.plannedMinutes ? `${s.minutes}m of ${s.plannedMinutes}m target (below 80% floor threshold)` : 'Partial focus session (below 80% floor threshold)'
            }, 'Partial'),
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
