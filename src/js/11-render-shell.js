/* =========================================================================
 * 5D. SHELL, THEME SURFACE, DUAL-VOICE SYNC & ROOT RENDERER
 * ========================================================================= */
function applyThemeSurface(theme, grayscale = false) {
  const dark = theme === 'dark';
  const gray = Boolean(grayscale);
  const nextVal = `${dark ? 'dark' : 'light'}${gray ? ':gray' : ''}`;
  if (dark) document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  document.documentElement.classList.toggle('grayscale-mode', gray);
  byId('meta-theme-color')?.setAttribute('content', dark ? '#131514' : '#F6F5F1');
  byId('meta-apple-bar')?.setAttribute('content', dark ? 'black' : 'default');
  if (lsGet(THEME_HINT_KEY) !== nextVal) lsSet(THEME_HINT_KEY, nextVal);
}

function setWorkspaceView(nextView) {
  const v = nextView === 'insights' ? 'insights' : 'focus';
  viewUi.activeView = v;
  const isIns = v === 'insights';
  if (isIns && viewUi.focusMode) viewUi.focusMode = false;
  byId('main-view-focus').hidden = isIns;
  byId('main-view-insights').hidden = !isIns;
  setActiveTab('nav-tab-focus', !isIns);
  setActiveTab('nav-tab-insights', isIns);
  renderFocusMode();
  if (isIns) renderInsightsView();
  renderClockTick();
}

function syncToggleBtn(id, active, label) {
  const btn = byId(id);
  btn.setAttribute('aria-pressed', String(active));
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.classList.toggle('is-on', active);
}

function renderHeaderControls() {
  const dark = state.theme === 'dark';
  applyThemeSurface(state.theme, state.grayscale);
  syncToggleBtn('btn-theme', dark, dark ? 'Theme: Night (switch to Day)' : 'Theme: Day (switch to Night)');
  byId('icon-theme-day').hidden = dark;
  byId('icon-theme-night').hidden = !dark;

  syncToggleBtn('btn-grayscale', state.grayscale, `Grayscale: ${state.grayscale ? 'On' : 'Off'}`);

  syncToggleBtn('btn-sound', state.chime, `Chime: ${state.chime ? 'On' : 'Off'}`);
  byId('icon-sound-on').hidden = !state.chime;
  byId('icon-sound-off').hidden = state.chime;
}

const VOICE_DOM_BINDINGS = [
  ['rail-title', (vc) => vc.railTitle],
  ['rail-sub', (vc) => vc.railSub],
  ['btn-open-recovery', (vc) => vc.railRecoveryTitle, 'title'],
  ['lbl-recovery-full', (vc) => vc.railRecoveryFull],
  ['posture-sec-title', (vc) => vc.postureTitle],
  ['posture-sec-hint', (vc) => vc.postureHint],
  ['posture-seg-group', (vc) => vc.postureGroupAria, 'aria-label'],
  ['btn-posture-seated', (vc) => vc.postureSeatTitle, 'title'],
  ['btn-posture-standing', (vc) => vc.postureStandTitle, 'title'],
  ['lbl-posture-seated', (vc) => vc.postureSeatedLbl],
  ['lbl-posture-standing', (vc) => vc.postureStandingLbl],
  ['ml-posture-seated-lbl', (vc) => vc.postureSeatedLbl],
  ['ml-posture-standing-lbl', (vc) => vc.postureStandingLbl],
  ['floor-dock-title', (vc) => vc.floorTitle],
  ['cues-card-title', (vc) => vc.cuesTitle],
  ['cues-card-sub', (vc) => vc.cuesSub],
  ['sleep-card-title', (vc) => vc.sleepTitle],
  ['sleep-card-sub', (vc) => vc.sleepSub],
  ['groggy-btn-title', (vc) => vc.drowsyBtn],
  ['groggy-rescue-head', (vc) => vc.drowsyHead],
  ['groggy-step-1', (vc) => vc.drowsySteps[0]],
  ['groggy-step-2', (vc) => vc.drowsySteps[1]],
  ['wins-card-title', (vc) => vc.winsTitle],
  ['wins-card-sub', (vc) => vc.winsSub],
  ['input-day-review', (vc) => vc.reviewPlaceholder, 'placeholder'],
  ['ledger-card-title', (vc) => vc.ledgerTitle],
  ['ledger-flag-r-label', (vc) => vc.ledgerFlagR],
  ['ins-base-partial-label', (vc) => vc.insBaselinePartial],
  ['ins-qual-sub', (vc) => vc.insQualSub(getRailModules(state))],
  ['ins-goal-sub', (vc) => vc.insGoalSub],
  ['ins-dom-sub', (vc) => vc.insDomSub],
  ['ins-rhy-rec-label', (vc) => vc.insRhyRecLegend],
  ['ins-radar-title', (vc) => vc.insRadarTitle],
  ['ins-corr-title', (vc) => vc.insCorrTitle],
  ['ins-corr-sub', (vc) => vc.insCorrSub],
  ['recovery-modal-badge', (vc) => vc.recBadge],
  ['recovery-modal-title', (vc) => vc.recTitle],
  ['recovery-modal-desc', (vc) => vc.recDesc],
  ['recovery-box-kicker', (vc) => vc.recBoxKicker],
  ['rec-check-1', (vc) => vc.recChecks[0]],
  ['rec-check-2', (vc) => vc.recChecks[1]],
  ['rec-check-3', (vc) => vc.recChecks[2]],
  ['rec-intent-label', (vc) => vc.recIntentLabel],
  ['input-recovery-intent', (vc) => vc.recIntentPlaceholder, 'placeholder'],
  ['btn-launch-10m', (vc) => vc.recLaunch10],
  ['btn-launch-15m', (vc) => vc.recLaunch15]
];

function renderVoiceCopy() {
  const vc = getVoiceCopy(state.voice);
  if (timer.statusMsg === VOICE_COPY.calm.timerInit || timer.statusMsg === VOICE_COPY.direct.timerInit) {
    timer.statusMsg = vc.timerInit;
  } else if (timer.statusMsg === VOICE_COPY.calm.timerPaused || timer.statusMsg === VOICE_COPY.direct.timerPaused) {
    timer.statusMsg = vc.timerPaused;
  } else if (timer.running && timer.phase === 'focus' && timer.isRecoverySprint) {
    timer.statusMsg = buildActiveFocusStatus();
  }
  for (const [id, pick, target] of VOICE_DOM_BINDINGS) {
    const node = byId(id);
    const val = pick(vc);
    if (target === 'aria-label') node.setAttribute('aria-label', val);
    else if (target) node[target] = val;
    else node.textContent = val;
  }
  byId('groggy-label').textContent = byId('groggy-rescue').hidden ? vc.drowsyShow : 'Hide';
  const [s3a, s3b, s3c] = vc.drowsyStep3Parts;
  byId('groggy-step-3').replaceChildren(s3a, el('strong', null, s3b), s3c);
}

function renderAll() {
  renderVoiceCopy();
  renderHeaderControls();
  renderFocusMode();
  renderGoalStrip();
  renderStageChrome();
  renderClockTick();
  renderDurations();
  renderRestView();
  renderDomainAndIntent();
  renderFloorAndStats();
  renderGuardrails();
  renderSessionLog();
  renderLedger();
  renderGoalManager();
  renderSettingsModal();
  renderNotesDrawer();
  renderInsightsView();
}
