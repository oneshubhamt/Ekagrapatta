/* =========================================================================
 * 5. RENDERERS (TARGETED 250ms TICK VS. DISCRETE STATE RENDER)
 * ========================================================================= */
import {
  DAY_MODE_META,
  PRESETS,
  getVoiceCopy
} from '../core/constants';
import {
  clampInt,
  daysUntil,
  formatDateNice,
  formatDurationCompact,
  formatFloorRatio,
  formatFloorValue,
  formatSignedClock,
  formatTimeFromTs,
  isValidRating
} from '../core/utils';
import {
  buildRatingPills,
  byButton,
  byId,
  byIdOrNull,
  byInput,
  el,
  getData,
  setActiveTab,
  setData,
  svgEl
} from '../core/dom';
import {
  getDesignCraft,
  getFrictionRules,
  getRailModules,
  getRestActivities,
  isGoalTerminal,
  isRailExpanded,
  sanitizeAccentToken,
  sanitizeTimerEndBehavior
} from '../core/schema';
import {
  activeDateKey,
  resolveBlockLabels,
  state
} from '../core/store';
import {
  countTrackWeekDays,
  getActiveCompanionTracks,
  getActiveDomain,
  getActiveDomains,
  getActiveGoal,
  getActiveTrackCycle,
  getCurrentGoalPhase,
  getDayFloorProgress,
  getDayProjection,
  getDayReadOnly,
  getDaySummary,
  getInscribedFocusBlocks,
  resolveDayRhythm
} from '../core/selectors';
import { buildLedgerDays } from '../core/analytics';
import { storage } from '../storage/engine';
import {
  focusUi,
  shellUi
} from '../runtime/state';
import {
  evaluateFocusFinish,
  getFocusStep,
  getRestRatingDayKey,
  getTargetMinutes,
  getTimerElapsedSec,
  getTimerRemainingSec,
  isRecoveryMode,
  isTimerIdle,
  isTimerOvertime,
  getTimer,
  isTimerRunning
} from '../timer/engine';
import {
  buildListPlannedRows,
  getNowLocalMin,
  markDaylinePulseRendered,
  renderDaylinePulse,
  renderTodayDayline
} from './dayline';
import type {
  DeepReadonly,
  DomHtmlId,
  DurationPreset,
  EagerDomHtmlId,
  ReadonlyGoalRecord,
  RestActivity,
  TimerPhase
} from '../types/index';

function syncLivePill(id: DomHtmlId, show: boolean, label: string): void {
  const pill = byIdOrNull(id);
  if (!pill) return;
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
let lastRenderedStagePhase: TimerPhase = 'focus';
let lastIgnitedFloorKey = '';
let lastClockTickSig = '';

export function resetFocusRenderCache(): void {
  lastRenderedClock = '';
  lastRenderedTitle = '';
  lastRenderedFocusPct = '';
  lastRenderedRestPct = '';
  lastFocusDoneSig = '';
  lastRenderedStagePhase = 'focus';
  lastIgnitedFloorKey = '';
  lastClockTickSig = '';
}

export function syncFocusDoneButton(force = false): void {
  const t = getTimer();
  const btn = byId('btn-focus-done');
  if (t.phase !== 'focus' || t.status === 'idle') {
    if (!btn.hidden) btn.hidden = true;
    lastFocusDoneSig = 'hidden';
    return;
  }
  const now = Date.now();
  const ev = evaluateFocusFinish(getTimerElapsedSec(now), t.targetSec);
  if (!ev.canLog) {
    if (!btn.hidden) btn.hidden = true;
    lastFocusDoneSig = 'hidden';
    return;
  }
  const pastTarget = getTimerRemainingSec(now) <= 0;
  const running = t.status === 'running';
  const armed = running && t.doneArmedUntil > now;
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

function syncHorizonTicks(elId: EagerDomHtmlId, mins: number): void {
  const host = byId(elId);
  const cleanMins = Math.max(1, Math.round(Number(mins) || 5));
  const sig = String(cleanMins);
  if (getData(host, 'mins') === sig) return;
  setData(host, 'mins', sig);
  const step = cleanMins <= 10 ? 1 : (cleanMins <= 60 ? 5 : (cleanMins <= 120 ? 10 : 15));
  const intervals = Math.min(12, Math.max(2, Math.round(cleanMins / step)));
  const mid = intervals % 2 === 0 ? intervals / 2 : -1;
  host.replaceChildren(...Array.from({ length: intervals + 1 }, (_, i) =>
    el('span', { className: 'horizon-tick' + (i === 0 || i === intervals || i === mid ? ' horizon-tick-major' : '') })
  ));
}

function renderClockNode(dispEl: HTMLElement, clockStr: string, ticking: boolean): void {
  if (getData(dispEl, 'clock') !== clockStr) {
    setData(dispEl, 'clock', clockStr);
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

export function renderClockTick(): void {
  const t = getTimer();
  const now = Date.now();
  const remSec = getTimerRemainingSec(now);
  const elapsedSec = getTimerElapsedSec(now);
  const clockStr = formatSignedClock(remSec);
  const pct = t.targetSec > 0 ? Math.min(100, Math.max(0, (elapsedSec / t.targetSec) * 100)) : 0;
  const pctStr = `${pct.toFixed(1)}%`;
  const running = isTimerRunning();
  const overtime = isTimerOvertime();
  const pastTarget = t.status !== 'idle' && remSec <= 0;
  const isActiveTimer = running || t.status !== 'idle';
  const phaseWord = t.phase === 'focus' ? 'Focus' : 'Rest';
  const stateSuffix = running ? (overtime ? ' over' : '') : ' paused';
  const compactLive = `${phaseWord}${stateSuffix} · ${clockStr}`;
  const clockChanged = lastRenderedClock !== clockStr;
  const notesOpen = !byId('notes-drawer').hidden;
  const doneArmed = running && t.doneArmedUntil > now;
  const recMode = isRecoveryMode();
  const dispEl = byId(t.phase === 'focus' ? 'clock-display' : 'rest-clock-display');
  const tickSig = `${t.phase}|${clockStr}|${pctStr}|${running ? 1 : 0}|${overtime ? 1 : 0}|${pastTarget ? 1 : 0}|${isActiveTimer ? 1 : 0}|${recMode ? 1 : 0}|${doneArmed ? 1 : 0}|${shellUi.activeView}|${notesOpen ? 1 : 0}`;
  if (tickSig === lastClockTickSig && getData(dispEl, 'clock') === clockStr && document.title === lastRenderedTitle) {
    renderDaylinePulse(false);
    return;
  }
  lastClockTickSig = tickSig;

  if (t.phase === 'focus') {
    const disp = byId('clock-display');
    renderClockNode(disp, clockStr, running);
    disp.classList.toggle('is-overtime', pastTarget);
    const fill = byId('progress-fill');
    if (lastRenderedFocusPct !== pctStr) {
      fill.style.width = pctStr;
      lastRenderedFocusPct = pctStr;
    }
    fill.classList.toggle('is-recovery', isRecoveryMode());
    fill.classList.toggle('is-active-fill', pct > 0 || t.status !== 'idle');
    if (clockChanged || t.doneArmedUntil > 0) syncFocusDoneButton(false);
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

  syncLivePill('notes-live-pill', notesOpen && isActiveTimer, compactLive);
  syncLivePill('insights-live-pill', shellUi.activeView === 'insights' && isActiveTimer, compactLive);
  syncLivePill('plan-live-pill', shellUi.activeView === 'plan' && isActiveTimer, compactLive);
  renderDaylinePulse(false);

  const nextTitle = running
    ? `${clockStr} · ${phaseWord} — Ekagra Patta`
    : 'Ekagra Patta';
  if (lastRenderedTitle !== nextTitle) {
    document.title = nextTitle;
    lastRenderedTitle = nextTitle;
  }
  if (clockChanged) lastRenderedClock = clockStr;
}

export function renderStatusLine(): void {
  const t = getTimer();
  const activeStatusEl = byId(t.phase === 'focus' ? 'status-line' : 'rest-status-line');
  if (activeStatusEl.textContent !== t.statusMsg) activeStatusEl.textContent = t.statusMsg;
}

export function renderRestDoneState(): void {
  byId('rest-featured-box').classList.toggle('is-done', getTimer().restDone);
}

export function renderStageChrome(): void {
  const t = getTimer();
  const isFocus = t.phase === 'focus';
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
  const isPaused = t.status === 'paused';
  const stagePill = byId('stage-phase-pill');
  stagePill.classList.toggle('is-overtime', isFocus && pastTarget);
  stagePill.classList.toggle('is-rest-overtime', !isFocus && pastTarget);
  stagePill.classList.toggle('is-paused', isPaused);
  stagePill.classList.toggle('is-recovery', isFocus && rec && !pastTarget);
  const goalAccent = sanitizeAccentToken(goal.accentToken, goal.kind);
  const stageDot = byId('stage-phase-dot');
  stageDot.classList.toggle('is-warn', (isFocus && rec) || (!isFocus && pastTarget));
  if (isFocus && !rec && !pastTarget) stageDot.setAttribute('data-accent', goalAccent);
  else stageDot.removeAttribute('data-accent');
  const baseStageLbl = isFocus ? (rec ? getVoiceCopy(state.config.voice).recPill : 'Focus') : 'Rest';
  byId('stage-phase-text').textContent = overtime
    ? `${baseStageLbl} · Overtime`
    : (pastTarget ? `${baseStageLbl} · Overtime (Paused)` : baseStageLbl);

  byId('btn-back-to-focus').hidden = isFocus || !idle;
  byId('btn-take-rest').hidden = !(isFocus && idle && !rec);
  byId('view-focus').hidden = !isFocus;
  byId('view-rest').hidden = isFocus;

  const phaseChanged = lastRenderedStagePhase !== t.phase;
  lastRenderedStagePhase = t.phase;
  const hero = byId('focus-hero-canvas');
  hero.classList.toggle('is-running', isFocus && t.status === 'running' && !rec);
  hero.classList.toggle('is-overtime', isFocus && pastTarget);
  hero.classList.toggle('is-paused', isFocus && isPaused);
  hero.classList.toggle('is-recovery', isFocus && rec);
  const phaseDot = byId('phase-dot');
  phaseDot.classList.toggle('is-warn', rec);
  if (!rec) phaseDot.setAttribute('data-accent', goalAccent);
  else phaseDot.removeAttribute('data-accent');

  const vc = getVoiceCopy(state.config.voice);
  const days = goal.targetDate ? daysUntil(goal.targetDate, activeDateKey) : null;
  byId('phase-label').textContent = rec
    ? vc.phaseRec(goal.name)
    : `${goal.name} · ${dom.name}${days !== null && days > 0 ? ` · ${days}d` : ''}`;
  syncPosturePill();

  const readOnly = storage.getMode() === 'readonly';
  const showNudges = isFocus && idle && !rec;
  const minusBtn = byButton('btn-nudge-minus');
  const plusBtn = byButton('btn-nudge-plus');
  minusBtn.hidden = plusBtn.hidden = !showNudges;
  if (showNudges) {
    const baseFocus = t.overrideFocusMin ?? state.config.focusMin;
    const mStep = getFocusStep(baseFocus, -1);
    const pStep = getFocusStep(baseFocus, 1);
    minusBtn.textContent = `−${mStep}m`;
    minusBtn.title = `Subtract ${mStep} focus ${mStep === 1 ? 'minute' : 'minutes'}`;
    minusBtn.disabled = readOnly || baseFocus <= 1;
    plusBtn.textContent = `+${pStep}m`;
    plusBtn.title = `Add ${pStep} focus ${pStep === 1 ? 'minute' : 'minutes'}`;
    plusBtn.disabled = readOnly || baseFocus >= 180;
  }

  const showRestNudges = !isFocus && idle;
  const rMinus = byButton('btn-rest-nudge-minus');
  const rPlus = byButton('btn-rest-nudge-plus');
  rMinus.hidden = rPlus.hidden = !showRestNudges;
  if (showRestNudges) {
    rMinus.disabled = readOnly || state.config.restMin <= 1;
    rPlus.disabled = readOnly || state.config.restMin >= 60;
  }

  byId('btn-reset').hidden = isFocus && ((idle && !rec) || overtime);
  byId('btn-rest-reset').hidden = !isFocus && (idle || overtime);
  renderStatusLine();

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
  restBar.classList.toggle('is-running', !isFocus && t.status === 'running');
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

  syncHorizonTicks('focus-horizon-ticks', isFocus ? getTargetMinutes() : state.config.focusMin);
  syncHorizonTicks('rest-horizon-ticks', !isFocus ? getTargetMinutes() : state.config.restMin);

  const skipMorph = focusUi.skipMorphOnce;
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

function syncSessionVeil(): void {
  const veilOn = isTimerRunning() && getDesignCraft(state).veil;
  byId('session-stage').classList.toggle('is-veiled', veilOn);
  document.body.classList.toggle('is-session-veiled', veilOn && shellUi.activeView === 'focus');
}

export function syncIntentPin(): void {
  const txt = state.local.intentText.trim();
  const showPin = getTimer().phase === 'focus' && isTimerRunning() && getDesignCraft(state).veil && Boolean(txt);
  const pinEl = byId('focus-intent-pin');
  pinEl.hidden = !showPin;
  if (showPin) pinEl.textContent = txt;
  byId('focus-hero-canvas').classList.toggle('is-intent-pinned', showPin);
}

function syncPosturePill(): void {
  const mods = getRailModules(state);
  const vc = getVoiceCopy(state.config.voice);
  const focusActive = shellUi.focusMode && shellUi.activeView === 'focus';
  const showPill = mods.posture && (!isRailExpanded(state) || focusActive);
  const pill = byButton('btn-posture-pill');
  pill.hidden = !showPill;
  pill.disabled = storage.getMode() === 'readonly';
  byId('posture-live-text').textContent = state.local.posture === 'standing' ? vc.postureStandingLive : vc.postureSeatedLive;
}

export function renderFocusMode(): void {
  const active = shellUi.focusMode && shellUi.activeView === 'focus';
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

function renderDurationNote(): void {
  byId('duration-note').textContent = (isTimerIdle() && !isRecoveryMode())
    ? 'Updates timer immediately'
    : 'Mid-session: applies to next block (or hit Reset)';
}

export function renderDurations(): void {
  byId('intervals-summary').textContent = `${state.config.focusMin} / ${state.config.restMin}m`;
  byId('interval-drawer').hidden = !focusUi.intervalsOpen;
  byId('btn-toggle-intervals').classList.toggle('is-open', focusUi.intervalsOpen);
  byId('btn-toggle-intervals').setAttribute('aria-expanded', String(focusUi.intervalsOpen));
  byId('intervals-caret').textContent = focusUi.intervalsOpen ? '▴' : '▾';

  const readOnly = storage.getMode() === 'readonly';
  const fIn = byInput('input-focus-min');
  const rIn = byInput('input-rest-min');
  fIn.readOnly = readOnly;
  rIn.readOnly = readOnly;
  if (document.activeElement !== fIn) fIn.value = String(state.config.focusMin);
  if (document.activeElement !== rIn) rIn.value = String(state.config.restMin);
  byButton('btn-focus-dec').disabled = readOnly || state.config.focusMin <= 1;
  byButton('btn-focus-inc').disabled = readOnly || state.config.focusMin >= 180;
  byButton('btn-rest-dec').disabled = readOnly || state.config.restMin <= 1;
  byButton('btn-rest-inc').disabled = readOnly || state.config.restMin >= 60;
  const autoRestEl = byInput('chk-auto-rest');
  autoRestEl.checked = state.config.autoRest;
  autoRestEl.disabled = readOnly;
  const isAutoEnd = sanitizeTimerEndBehavior(state.config.timerEndBehavior) === 'auto';
  setActiveTab('btn-end-overtime', !isAutoEnd, 'aria-pressed');
  setActiveTab('btn-end-auto', isAutoEnd, 'aria-pressed');
  byButton('btn-end-overtime').disabled = readOnly;
  byButton('btn-end-auto').disabled = readOnly;

  const matched = PRESETS.find((p) => p.focus === state.config.focusMin && p.rest === state.config.restMin);
  const presetLabel = (p: DurationPreset): string => (state.config.voice === 'direct' && p.directLabel) ? p.directLabel : p.label;
  byId('preset-status').textContent = matched ? presetLabel(matched) : `Custom · ${state.config.focusMin}m focus / ${state.config.restMin}m rest`;

  byId('preset-strip').replaceChildren(...PRESETS.map((p) =>
    el('button', {
      type: 'button',
      className: 'preset-btn' + (matched && matched.id === p.id ? ' is-active' : ''),
      disabled: readOnly,
      dataset: { presetFocus: String(p.focus), presetRest: String(p.rest) }
    }, presetLabel(p))
  ));
  renderDurationNote();
}

function buildRestDrawerRows(list: readonly DeepReadonly<RestActivity>[], activeIdx: number): HTMLButtonElement[] {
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

export function renderRestView(): void {
  const todayDay = getDayReadOnly(state, getRestRatingDayKey());
  const latest = getInscribedFocusBlocks(todayDay)[0] || null;
  const ratingRow = byId('rest-rating-row');
  const showRating = state.config.restRatingPrompt !== false && Boolean(latest);
  ratingRow.hidden = !showRating;
  if (showRating && latest) {
    const isPart = latest.source === 'partial';
    byId('rest-rating-label').textContent = latest.rating
      ? `Last ${isPart ? 'Session' : 'Block'} Focus · ${latest.rating}/5`
      : `Rate Last ${isPart ? 'Session' : 'Block'} (${latest.actualMin}m${isPart ? ' Partial' : ''})`;
    byId('rest-rating-pills').replaceChildren(...buildRatingPills(latest.rating, 'restRating', {}, storage.getMode() === 'readonly'));
  }

  const t = getTimer();
  const list = getRestActivities(state);
  const activeIdx = clampInt(t.selectedRestIdx, 0, Math.max(0, list.length - 1), 0);
  const picked = list[activeIdx] || list[0];
  byId('rest-featured-title').textContent = picked ? picked.title : '';
  const descEl = byId('rest-featured-desc');
  descEl.textContent = picked?.desc || '';
  descEl.hidden = !picked?.desc;
  byInput('chk-rest-done').checked = t.restDone;
  renderRestDoneState();

  const canSwitch = list.length > 1;
  const isRestListOpen = canSwitch && focusUi.restListOpen;
  const switchBtn = byButton('btn-toggle-rest-list');
  switchBtn.disabled = !canSwitch;
  switchBtn.classList.toggle('is-on', isRestListOpen);
  switchBtn.setAttribute('aria-expanded', String(isRestListOpen));
  byId('rest-switch-label').textContent = `Switch (${list.length})`;
  byId('rest-switch-caret').textContent = isRestListOpen ? '▴' : '▾';
  byButton('btn-shuffle-rest').disabled = !canSwitch;

  const drawer = byId('rest-options-list');
  drawer.hidden = !isRestListOpen;
  if (isRestListOpen) {
    drawer.replaceChildren(...buildRestDrawerRows(list, activeIdx));
  }
}

function formatGoalCountdown(g: ReadonlyGoalRecord): string {
  if (!g.targetDate) return g.kind === 'track' ? 'Ongoing' : 'No Date';
  const days = daysUntil(g.targetDate, activeDateKey);
  if (days === null) return 'No Date';
  return days > 0 ? `${days}d left` : days === 0 ? 'Today' : `${Math.abs(days)}d ago`;
}

export function renderGoalStrip(scrollActiveIntoView = false): void {
  const activeGoal = getActiveGoal();
  const activeCompanions = getActiveCompanionTracks(state);
  byId('goal-strip-heading').textContent = activeCompanions.length > 0
    ? `1 North Star + ${activeCompanions.length} Companion ${activeCompanions.length === 1 ? 'Track' : 'Tracks'} · Tap to switch`
    : `${activeGoal.kind === 'track' ? 'Active Track' : 'Active Goal'} · One Primary Focus at a Time`;

  const otherActive = state.goals.filter((g) => g.status === 'active' && g.id !== activeGoal.id);
  const otherOpen = state.goals.filter((g) => !isGoalTerminal(g) && g.status !== 'active' && g.id !== activeGoal.id);
  const visible = [activeGoal, ...otherActive, ...otherOpen];

  const readOnly = storage.getMode() === 'readonly';
  const grid = byId('goal-cards-grid');
  grid.classList.toggle('is-single', visible.length === 1);
  let activeBtn: HTMLButtonElement | null = null;
  const cards: HTMLButtonElement[] = [];

  for (const g of visible) {
    const active = g.id === activeGoal.id;
    const isCompanion = !active && g.status === 'active' && g.kind === 'track';
    const dateBit = g.targetDate ? formatDateNice(g.targetDate, false) : '';
    const curPhase = g.kind === 'goal' ? getCurrentGoalPhase(g, activeDateKey) : null;
    const activeCycle = g.kind === 'track' ? getActiveTrackCycle(g) : null;
    const subParts: string[] = [];
    if (curPhase) subParts.push(`Phase ${curPhase.index + 1}/${curPhase.total} · ${curPhase.phase.name}`);
    else if (activeCycle) {
      const weekDays = countTrackWeekDays(state, g.id, activeCycle, activeDateKey);
      subParts.push(`${activeCycle.name} · ${weekDays}/${activeCycle.weeklyTargetDays}d wk`);
    } else if (dateBit) subParts.push(dateBit);
    if (g.tentative) subParts.push(g.tentative);
    if (g.status === 'paused' && g.pauseState?.resumeDate) subParts.push(`Resume ${formatDateNice(g.pauseState.resumeDate, false)}`);
    subParts.push(active ? 'Active Focus' : (g.status === 'active' ? (g.kind === 'goal' ? 'Primary Goal' : 'Companion') : (g.status === 'paused' ? 'Paused' : 'Planned')));

    const isTrack = g.kind === 'track';
    const kindWord = isTrack ? 'Track' : 'Goal';
    const btn = el('button', {
      type: 'button',
      className: 'goal-card col' + (active ? ' is-active' : (isCompanion ? ' is-companion' : '')),
      disabled: readOnly && !active,
      dataset: { goalId: g.id, accent: sanitizeAccentToken(g.accentToken, g.kind) },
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
    cards.push(btn);
  }
  grid.replaceChildren(...cards);

  if (scrollActiveIntoView && activeBtn) {
    activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  }
}

export function renderDomainAndIntent(): void {
  const readOnly = storage.getMode() === 'readonly';
  const inp = byInput('input-intent');
  inp.readOnly = readOnly;
  if (document.activeElement !== inp) inp.value = state.local.intentText;

  const goal = getActiveGoal();
  const activeDom = getActiveDomain();
  const domains = getActiveDomains(goal);
  const showPosture = getRailModules(state).posture;

  byId('domain-chips').replaceChildren(...domains.map((d) => {
    const sel = d.id === activeDom.id;
    return el('button', {
      type: 'button',
      className: 'chip' + (sel ? ' is-active' : ''),
      disabled: readOnly && !sel,
      dataset: { domainId: d.id },
      'aria-pressed': String(sel),
      title: showPosture ? `${d.name} (default: ${d.defaultPosture === 'standing' ? 'Standing' : 'Seated'})` : d.name
    }, d.name);
  }));
}

export function renderFloorAndStats(): void {
  const day = getDayReadOnly(state, activeDateKey);
  const sum = getDaySummary(day);
  const rhythm = resolveDayRhythm(state, activeDateKey, day);
  const prog = getDayFloorProgress(sum, rhythm);
  const unit = rhythm.unit;
  const done = prog.done;
  const floor = prog.floor;
  const met = prog.met;
  const isZeroRest = rhythm.isZeroRest;

  const isZeroFloor = floor === 0;
  const modeTag = rhythm.isPinned
    ? ' · Pinned'
    : (rhythm.mode === 'light' ? ' · Light' : (rhythm.mode === 'sprint' ? ' · Sprint' : (rhythm.mode === 'rest' && floor > 0 ? ' · Rest' : '')));
  const seasonTag = rhythm.season ? ` · ${rhythm.season.name}` : '';
  byId('floor-label').textContent = isZeroRest
    ? `Rest Day · 0 Floor${seasonTag}`
    : (isZeroFloor
        ? `${DAY_MODE_META[rhythm.mode]?.label || 'Light'} · 0 Floor${seasonTag}`
        : `${formatFloorValue(done, unit)} / ${formatFloorValue(floor, unit)} Floor${modeTag}`);

  const readOnly = storage.getMode() === 'readonly';
  const minFloor = unit === 'minutes' ? 15 : 1;
  const maxFloor = unit === 'minutes' ? 720 : 16;
  const decBtn = byButton('btn-floor-dec');
  const incBtn = byButton('btn-floor-inc');
  decBtn.disabled = readOnly || isZeroRest || floor <= minFloor;
  incBtn.disabled = readOnly || isZeroRest || floor >= maxFloor;
  const restTip = isZeroRest ? 'Today is a Rest Day — switch Day Rhythm in Plan or Settings to set a floor' : '';
  const stepUnit = unit === 'minutes' ? '15m' : '1 block';
  decBtn.title = restTip || `Decrease today's floor by ${stepUnit}`;
  incBtn.title = restTip || `Increase today's floor by ${stepUnit}`;

  const resetBtn = byButton('btn-floor-reset-today');
  resetBtn.hidden = !rhythm.isPinned;
  resetBtn.disabled = readOnly;

  const vc = getVoiceCopy(state.config.voice);
  const st = byId('floor-status');
  st.textContent = isZeroRest
    ? 'Intentional Rest Day — recharge guilt-free.'
    : (isZeroFloor
        ? 'No floor target set for this day — any focus is a bonus.'
        : (met ? vc.floorMet : (rhythm.season ? `${rhythm.season.name} · ${vc.floorIdle}` : vc.floorIdle)));
  st.classList.toggle('txt-sage', met || (isZeroFloor && sum.focusMinutes > 0));
  st.classList.toggle('fw-600', met);

  const rawIgniteIdx = focusUi.igniteFloorIdx;
  const dayInscribed = getInscribedFocusBlocks(day);
  const latestBlkId = unit === 'minutes'
    ? (dayInscribed[0]?.id || '')
    : (dayInscribed.find((b) => b.source !== 'partial')?.id || '');
  const igniteKey = rawIgniteIdx !== null ? `${activeDateKey}:${sum.blocks}:${latestBlkId}:${rawIgniteIdx}` : '';
  const igniteIdx = (igniteKey && igniteKey !== lastIgnitedFloorKey) ? rawIgniteIdx : null;
  lastIgnitedFloorKey = igniteKey;
  const floorHost = byId('floor-blocks');
  if (unit === 'minutes') {
    floorHost.classList.remove('is-dense');
    const ratio = floor > 0 ? Math.min(1, done / floor) : (done > 0 ? 1 : 0);
    const isBonus = floor > 0 && done > floor;
    const igniteBar = igniteIdx !== null && ratio > 0;
    const barSvg = svgEl('svg', {
      class: 'floor-bar-svg',
      viewBox: '0 0 200 10',
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': isZeroRest ? 'Rest Day (0 floor)' : (isZeroFloor ? '0 floor target' : `${formatFloorValue(done, 'minutes')} of ${formatFloorValue(floor, 'minutes')} floor`)
    },
      svgEl('rect', { x: 0, y: 0, width: 200, height: 10, rx: 5, class: 'floor-bar-track' }),
      ratio > 0 && svgEl('rect', {
        x: 0, y: 0, width: (ratio * 200).toFixed(1), height: 10, rx: 5,
        class: 'floor-bar-fill' + (isBonus ? ' is-bonus' : '') + (igniteBar ? ' is-igniting' : '')
      }),
      floor >= 60 && svgEl('line', { x1: 50, y1: 1, x2: 50, y2: 9, class: 'floor-bar-tick' }),
      floor >= 60 && svgEl('line', { x1: 100, y1: 1, x2: 100, y2: 9, class: 'floor-bar-tick' }),
      floor >= 60 && svgEl('line', { x1: 150, y1: 1, x2: 150, y2: 9, class: 'floor-bar-tick' })
    );
    floorHost.replaceChildren(barSvg);
  } else {
    const count = Math.max(floor, sum.blocks);
    floorHost.classList.toggle('is-dense', count > 10);
    floorHost.replaceChildren(...Array.from({ length: count }, (_, i) => {
      const filled = i < sum.blocks;
      const bonus = i >= floor;
      const ignite = filled && igniteIdx === i;
      return el('div', {
        className: 'floor-block' + (filled ? (bonus ? ' is-bonus' : ' is-filled') : '') + (ignite ? ' is-igniting' : ''),
        title: filled ? (bonus ? 'Bonus block' : 'Completed floor block') : 'Remaining floor block'
      });
    }));
  }

  byId('metric-blocks').textContent = `${sum.blocks} ${sum.blocks === 1 ? 'block' : 'blocks'}`;
  byId('metric-mins').textContent = `${sum.focusMinutes}m focused`;
  const standMetric = byId('metric-standing');
  standMetric.hidden = !getRailModules(state).posture;
  standMetric.textContent = `${sum.standingBlocks} standing`;
}

export function renderGuardrails(): void {
  const vc = getVoiceCopy(state.config.voice);
  const mods = getRailModules(state);
  const anyMod = mods.posture || mods.cues || mods.sleep;
  const expanded = isRailExpanded(state);
  const readOnly = storage.getMode() === 'readonly';
  const rules = getFrictionRules(state);
  const day = getDayReadOnly(state, activeDateKey);
  let doneCount = 0;

  byId('friction-list').replaceChildren(...rules.map((rule) => {
    const checked = Boolean(day.friction[rule.id]);
    if (checked) doneCount += 1;
    return el('li', { className: 'checklist-item' + (checked ? ' is-done' : '') },
      el('label', null,
        el('input', { type: 'checkbox', checked, disabled: readOnly, dataset: { frictionId: rule.id } }),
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
  const frictionListHidden = allLocked && !focusUi.frictionExpanded;
  byId('friction-list').hidden = frictionListHidden;
  const frictionToggleBtn = byId('btn-friction-toggle');
  frictionToggleBtn.textContent = focusUi.frictionExpanded ? 'Collapse' : 'Review';
  frictionToggleBtn.setAttribute('aria-expanded', String(!frictionListHidden));

  byId('nap-dot').classList.toggle('is-warn', !day.napFree);
  byId('nap-title').textContent = day.napFree ? vc.napFreeTitle : 'Daytime Nap Logged';
  byId('nap-sub').textContent = day.napFree ? vc.napFreeSub : vc.napTakenSub;
  const napBtn = byButton('btn-toggle-nap');
  napBtn.textContent = day.napFree ? vc.napBtnTake : vc.napBtnClear;
  napBtn.disabled = readOnly;
  const recWins = getDaySummary(day).recoveryWins;
  const winsVal = byId('recovery-wins-val');
  winsVal.textContent = String(recWins);
  winsVal.classList.toggle('is-earned', recWins > 0);

  // Unified right panel state, Pattern A collapsed layout, and modular visibility
  byId('workspace-grid').classList.toggle('is-rail-collapsed', !expanded);
  byId('readiness-panel').classList.toggle('is-collapsed', !expanded);
  byId('wins-card-title').hidden = !expanded;
  byId('wins-meta').hidden = !expanded;
  const summaryEl = byId('rail-summary');
  summaryEl.hidden = expanded;
  const parts: string[] = [];
  if (mods.posture) parts.push(state.local.posture === 'standing' ? 'Standing' : 'Seated');
  if (recWins > 0) parts.push(vc.insKpiWinEmpty(recWins));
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

  const seated = state.local.posture === 'seated';
  setActiveTab('btn-posture-seated', seated, 'aria-pressed');
  setActiveTab('btn-posture-standing', !seated, 'aria-pressed');
  byButton('btn-posture-seated').disabled = readOnly;
  byButton('btn-posture-standing').disabled = readOnly;

  const bodyEl = byId('rail-body');
  byId('rail-sec-posture').hidden = !expanded || !mods.posture;
  byId('rail-sec-sleep').hidden = !expanded || !mods.sleep;
  byId('rail-sec-cues').hidden = !expanded || !mods.cues;
  bodyEl.classList.toggle('has-two-col', expanded && mods.cues);

  syncPosturePill();
}

export function renderSessionLog(): void {
  const proj = getDayProjection(state, activeDateKey);
  const day = proj.day;
  const sum = proj.summary;
  const inscribed = proj.inscribedBlocks;
  const plannedCount = proj.plannedBlocks.length;
  const dateSub = formatDateNice(activeDateKey, true);
  byId('today-date-label').textContent = plannedCount > 0 ? `${dateSub} · ${plannedCount} planned` : dateSub;
  byId('today-mins-pill').textContent = sum.blocks > 0
    ? `${sum.blocks} ${sum.blocks === 1 ? 'block' : 'blocks'} · ${formatDurationCompact(sum.focusMinutes)}`
    : `${formatDurationCompact(sum.focusMinutes)} focused`;

  const readOnly = storage.getMode() === 'readonly';
  byButton('btn-open-manual-log').disabled = readOnly;
  const headInp = byInput('input-day-headline');
  headInp.readOnly = readOnly;
  if (document.activeElement !== headInp) {
    headInp.value = day.headline || '';
    byId('day-headline-status').textContent = day.headline ? 'Saved' : '';
  }

  renderTodayDayline(proj);
  if (focusUi.daylineMode === 'stream') return;

  const listNodes = buildListPlannedRows(proj.plannedBlocks, activeDateKey, getNowLocalMin(Date.now(), state.config.dayCutoffMin), readOnly);
  if (inscribed.length === 0) {
    listNodes.push(
      el('div', { className: 'log-empty' },
        el('p', { className: 'm-0' }, 'No completed blocks yet today.'),
        el('p', { className: 'log-empty-sub' }, 'Start a block above or tap + Log to record an offline session.')
      )
    );
    byId('session-log-list').replaceChildren(...listNodes);
    markDaylinePulseRendered();
    return;
  }
  if (listNodes.length > 0) listNodes.push(el('span', { className: 'dl-list-section-lbl' }, `Completed (${inscribed.length})`));

  const completedRows = inscribed.map((blk, idx) => {
    const labels = resolveBlockLabels(blk);
    const gName = labels.goalName;
    const dName = labels.domainName;
    const isTrack = labels.liveGoal?.kind === 'track';
    const headline = blk.intent || dName;
    const timeStr = formatTimeFromTs(blk.endAt || blk.startAt);
    const rowKey = `${activeDateKey}:${blk.id}`;
    const armed = focusUi.confirmDeleteSessionKey === rowKey;
    const ratingOpen = focusUi.ratingSessionKey === rowKey;
    const hasRating = isValidRating(blk.rating);
    const isManual = blk.source === 'manual';
    const isPartial = blk.source === 'partial';
    const isRecovery = blk.source === 'recovery';

    return el('div', { className: 'log-row col gap-xs' },
      el('div', { className: 'between' },
        el('div', { className: 'log-left' },
          el('p', { className: 'log-task', title: headline }, headline),
          el('div', { className: 'log-meta row-wrap' },
            timeStr && el('span', { className: 'mono' }, timeStr),
            timeStr && el('span', null, '·'),
            el('span', { className: (isTrack ? 'txt-track' : 'txt-sage') + ' fw-600' }, gName),
            blk.intent && el('span', { className: 'tag-pill tag-domain' }, dName),
            getRailModules(state).posture && el('span', { className: 'tag-pill' }, blk.posture === 'standing' ? 'Standing' : 'Seated'),
            isManual && el('span', { className: 'tag-pill tag-manual' }, 'Manual'),
            isPartial && el('span', {
              className: 'tag-pill tag-partial',
              title: blk.plannedMin ? `${blk.actualMin}m of ${blk.plannedMin}m target (below 80% floor threshold)` : 'Partial focus session (below 80% floor threshold)'
            }, 'Partial'),
            isRecovery && el('span', { className: 'tag-pill tag-recovery' }, getVoiceCopy(state.config.voice).recPill)
          )
        ),
        el('div', { className: 'row gap-xs' },
          el('button', {
            type: 'button',
            className: 'btn-log-rate' + (hasRating ? ' is-rated' : ''),
            disabled: readOnly,
            dataset: { rateSessionKey: rowKey },
            'aria-expanded': String(ratingOpen),
            'aria-controls': ratingOpen ? 'log-rate-bar-active' : null,
            title: hasRating ? `Focus quality ${blk.rating}/5 — tap to change` : 'Rate focus quality (1–5)'
          }, hasRating ? `${blk.rating}/5` : 'Rate'),
          el('span', { className: 'log-mins' }, `${blk.actualMin}m`),
          el('button', {
            type: 'button',
            className: armed ? 'btn-terra-soft btn-xs' : 'btn-log-del',
            disabled: readOnly,
            dataset: { delSessionIdx: String(idx), delSessionKey: rowKey },
            'aria-label': armed ? `Confirm remove ${blk.actualMin}m ${headline} session` : `Remove ${blk.actualMin}m ${headline} session`,
            title: armed ? 'Tap again to remove this session' : 'Remove accidental session'
          }, armed ? 'Del?' : '×')
        )
      ),
      ratingOpen && el('div', { id: 'log-rate-bar-active', className: 'log-rate-bar between-wrap gap-xs' },
        el('span', { className: 'muted txt-xs' }, 'Focus quality (tap active to clear):'),
        el('div', { className: 'rating-pills row gap-xs', role: 'group', 'aria-label': `Rate ${headline} session 1 to 5` },
          ...buildRatingPills(blk.rating, 'pickSessionRating', { sessionIdx: String(idx) }, readOnly)
        )
      )
    );
  });
  byId('session-log-list').replaceChildren(...listNodes, ...completedRows);
  markDaylinePulseRendered();
}

export function renderLedger(): void {
  const days = buildLedgerDays(state, activeDateKey);
  const showSleep = getRailModules(state).sleep;
  let metCount = 0;
  let restCount = 0;

  byId('ledger-legend-u').hidden = !showSleep;
  byId('ledger-grid').replaceChildren(...days.map((d) => {
    if (d.floorMet) metCount += 1;
    if (d.isRestDay) restCount += 1;
    const cellCls = 'ledger-cell' + (d.isRestDay ? ' is-rest' : (d.floorMet ? ' is-met' : (d.hasActivity ? ' is-progress' : '')));
    const cellTxt = d.isRestDay
      ? (d.focusMinutes > 0 ? (d.floorUnit === 'minutes' ? formatDurationCompact(d.focusMinutes) : `${d.blocks}b`) : '○')
      : formatFloorRatio(d.done, d.floor, d.floorUnit);
    const tip = d.isRestDay
      ? `${d.key}: Rest Day (${d.focusMinutes}m) — open in Plan`
      : `${d.key}: ${formatFloorRatio(d.done, d.floor, d.floorUnit)} ${d.floorUnit === 'minutes' ? 'floor' : 'blocks'} (${d.focusMinutes}m) — open in Plan`;
    return el('button', {
      type: 'button',
      className: 'ledger-col col' + (d.isToday ? ' is-today' : ''),
      dataset: { openPlanDate: d.key },
      'aria-label': `Inspect ${formatDateNice(d.key, true)} in Plan`,
      title: tip
    },
      el('span', { className: 'ledger-dow' }, d.dow),
      el('span', { className: 'ledger-num' }, String(d.dayNum)),
      el('span', { className: cellCls }, cellTxt),
      el('span', { className: 'ledger-flags row' },
        showSleep && d.napFree && el('span', { className: 'flag-u', title: 'Nap-free day' }, 'U'),
        d.recoveryWins > 0 && el('span', { className: 'flag-r', title: getVoiceCopy(state.config.voice).ledgerFlagTitle(d.recoveryWins) }, d.recoveryWins > 1 ? `R${d.recoveryWins}` : 'R')
      )
    );
  }));
  const targetDays = 7 - restCount;
  byId('ledger-summary').textContent = targetDays === 0
    ? 'Rest week · 7 rest'
    : (restCount > 0 ? `${metCount}/${targetDays} floors · ${restCount} rest` : `${metCount}/7 floors`);
}
