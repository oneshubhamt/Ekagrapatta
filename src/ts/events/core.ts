/* =========================================================================
 * 8A. CORE WORKSPACE, TIMER, NOTES, GOALS, SETTINGS & LIFECYCLE EVENTS
 * ========================================================================= */
import { DAY_MODES, DESIGN_CRAFT_KEYS, GOAL_ACCENT_TOKENS, TIMER_MIN_LOG_SEC, TIMER_MIN_RATIO, WEEKDAY_KEYS, getVoiceCopy } from '../core/constants';
import {
  assertNever,
  clampInt,
  isOneOf,
  isValidIsoDate,
  isValidRating,
  parseEntityId
} from '../core/utils';
import {
  byId,
  byInput,
  bySelect,
  byTextArea,
  closestEl,
  closestFromEvent,
  closestFromEventAs,
  dataDateKey,
  dataId,
  eventEl,
  getData,
  getVisibleFocusables,
  onChange as domOnChange,
  onClick as domOnClick,
  onInput as domOnInput,
  onSelectChange as domOnSelectChange,
  onTextAreaInput as domOnTextAreaInput
} from '../core/dom';
import { getFrictionRules, getRestActivities, isGoalTerminal, parseNoteKey } from '../core/schema';
import { activeDateKey, findDomainById, findGoalById, state } from '../core/store';
import { getActiveDomains, getActiveGoal } from '../core/selectors';
import { storage } from '../storage/engine';
import {
  checkMidnightRollover,
  clearSessionDeleteArm,
  dataUi,
  focusUi,
  getActiveDateKey,
  gm,
  isCalendarGuardStale,
  mlUi,
  notesUi,
  planUi,
  resetGmSubpanels,
  runCalendarGuardNow,
  setFocusUiState,
  setGoalManagerState,
  setManualLogTarget,
  setNotesDrawerState,
  setPlanUiState,
  settingsUi,
  shellUi,
  showToast,
  startCalendarGuard,
  stopCalendarGuard,
  toggleFocusDrawer,
  toggleFocusRatingSessionKey
} from '../runtime/state';
import { acquireWakeLock, ensureAudioCtx, releaseWakeLock } from '../runtime/cues';
import {
  ensureTimerInterval, evaluateFocusFinish, finishCurrentPhase, flushActiveFocusContext,
  getRestRatingDayKey, handleFocusDoneClick, isRecoveryMode, isTimerIdle, isTimerOvertime,
  isTimerRunning, launchRecoverySprint, resetTimer, returnToFocusView,
  selectRestActivity, setDurations, setRestActivityDone, setTimerEndBehavior,
  shuffleRestActivity, stepDefaultFocus, stepFocus, stepRest, takeStandaloneRest,
  getTimer, tickTimer, toggleTimer, writeLiveTimer
} from '../timer/engine';
import { isDaylineDragActive, renderTodayDayline } from '../views/dayline';
import { renderDurations, renderGuardrails, renderRestView, renderSessionLog } from '../views/focus';
import { renderGoalManager } from '../views/goal-manager';
import { renderManualLogModal, syncManualLogControls } from '../views/modals';
import { getNotesDiaryDateKey, renderNotesSearch } from '../views/notes';
import { renderPlanView } from '../views/plan-sheet';
import { setWorkspaceView } from '../views/shell';
import {
  MODAL_IDS, adjustFloor, clearPendingDayHeadline, closeModal, ensureWritable, exportAllNotesMd,
  exportCurrentNoteMd, flushPendingDayHeadline, flushPendingRemoteSync, getOpenModal,
  handleSessionDeleteClick, hasPendingDayHeadline, hasPendingRemoteSync, insertScratchStamp,
  jumpNotesToActiveDomain, moveScratchToActiveDomain, openManualLogModal, openNotesDrawer,
  openNotesSearchHit, openRecoveryModal, resetTodayFloorPin, saveActiveNoteDraft, saveManualLog,
  scheduleDayHeadlineSave, selectDomain, selectNotesDomain, setAutoRest, setDiaryDate,
  setFocusMode, setIntentText, setNotesTab, setPosture, setSessionRating, shiftDiaryDate,
  toggleChime, toggleFrictionRule, toggleGrayscale, toggleNapFree, toggleNotesSearch, toggleTheme
} from '../actions/focus';
import {
  addCueItemFromSettings,
  addRestRitualFromSettings,
  applyDayRhythmPreset,
  applyFrictionPreset,
  cancelSettingsRowEdit,
  cloneCurrentRhythmIntoSeasonForm,
  closeRhythmSeasonForm,
  cycleDefaultWeekdayMode,
  cycleSeasonDraftWeekday,
  deleteFrictionRule,
  deleteRestActivity,
  deleteRhythmSeason,
  deleteSettingsRowAndFocus,
  focusMovedRowControl,
  mutateFrictionRules,
  mutateRestActivities,
  openRhythmSeasonForm,
  openSettingsModal,
  resetDefaultWeekRhythm,
  resetRestActivitiesToDefault,
  saveCueEdit,
  saveRestRitualEdit,
  saveRhythmSeason,
  setAppVoice,
  setDayRhythm,
  setDesignCraft,
  setFloorModeCalc,
  setFloorUnit,
  setRailModule,
  setRailState,
  setRestRatingPrompt,
  setSeasonDraftCustomWeek,
  setSeasonDraftModeCalc,
  setSeasonDraftUnit,
  setSettingsTab,
  setTextScale,
  startSettingsRowEdit,
  stepDefaultFloorMode,
  stepSeasonDraftMode,
  stepTextScale,
  swapListItem,
  toggleRailExpanded,
  toggleSettingsAccordion
} from '../actions/settings';
import {
  applyBackupJsonText,
  copyBackupJson,
  copyDiagnostics,
  exportBackup,
  exportCsv,
  importBackup,
  openDataModal,
  toggleDataPasteDrawer,
  triggerBackupImportFile
} from '../actions/data';
import {
  activateGoal, addDomainToSelectedGoal, archiveDomain, archiveSelectedGoal, cancelDomainRename,
  cancelNewGoalInManager, closeGoalPhaseEditor, closeTrackCycle, closeTrackCycleEditor,
  completeSelectedGoal, createGoalFromModal, deleteGoalPhase, deleteSelectedGoal, deleteTrackCycle, getSelectedGoal,
  openCloseTrackCyclePanel, openGoalFromArchivePlate, openGoalLastDomainNote, openGoalManager,
  openGoalPhaseEditor, openTrackCycleEditor, pauseSelectedGoal, restoreDomain, restoreSelectedGoal,
  saveDomainRename, saveGoalPhase, saveSelectedGoalDetails, saveTrackCycle, selectGoalInManager,
  setGoalManagerView, setNewGoalKindInManager, setSelectedGoalAccent, setSelectedGoalKind,
  setSelectedGoalPlanned, startDomainRename, startNewGoalInManager, toggleCompanionTrack,
  toggleDomainPosture, toggleGoalCompletePanel, toggleGoalPausePanel
} from '../actions/goals';
import { closeDaylineComposer } from '../actions/dayline';
import { closeCalendarEventEditor, closePlanSketchEditor, openPlanForDate, togglePlanRhythmPicker, togglePlanTools } from '../actions/plan';
import type {
  CycleId,
  DomId,
  DomInputId,
  DomSelectId,
  DomTextAreaId,
  DomainId,
  GoalId,
  IsoDateKey,
  ModalId,
  PhaseId,
  RestActivityId,
  RuleId,
  SeasonId,
  Unsubscribe
} from '../types/index';

let activeEventSignal: AbortSignal | undefined;
const modalEventAborts = new Map<ModalId, AbortController>();
let unsubFocusHeadlineCommit: Unsubscribe | null = null;

function withEventSignal(signal: AbortSignal | undefined, fn: () => void): void {
  const prev = activeEventSignal;
  activeEventSignal = signal;
  try {
    fn();
  } finally {
    activeEventSignal = prev;
  }
}

const listenOpts = (extra?: AddEventListenerOptions): AddEventListenerOptions | undefined =>
  activeEventSignal ? { ...extra, signal: activeEventSignal } : extra;

const onClick = (id: DomId, fn: (ev: MouseEvent) => void): void => domOnClick(id, fn, activeEventSignal);
const onInput = (id: DomInputId, fn: (node: HTMLInputElement, ev: Event) => void): void => domOnInput(id, fn, activeEventSignal);
const onTextAreaInput = (id: DomTextAreaId, fn: (node: HTMLTextAreaElement, ev: Event) => void): void => domOnTextAreaInput(id, fn, activeEventSignal);
const onChange = (id: DomInputId, fn: (node: HTMLInputElement, ev: Event) => void): void => domOnChange(id, fn, activeEventSignal);
const onSelectChange = (id: DomSelectId, fn: (node: HTMLSelectElement, ev: Event) => void): void => domOnSelectChange(id, fn, activeEventSignal);

export function teardownModalEvents(id?: ModalId): void {
  if (id) {
    const ctrl = modalEventAborts.get(id);
    if (ctrl) {
      ctrl.abort();
      modalEventAborts.delete(id);
    }
    return;
  }
  for (const ctrl of modalEventAborts.values()) ctrl.abort();
  modalEventAborts.clear();
}

export function teardownCoreCommitListener(): void {
  if (unsubFocusHeadlineCommit) {
    unsubFocusHeadlineCommit();
    unsubFocusHeadlineCommit = null;
  }
}

function wireHeaderAndModalEvents(): void {
  onClick('btn-theme', toggleTheme);
  onClick('btn-grayscale', toggleGrayscale);
  onClick('btn-sound', toggleChime);

  // Shared backdrop-click close across all modals & drawers
  MODAL_IDS.forEach((modalId) => {
    onClick(modalId, (ev) => {
      if (ev.target === byId(modalId)) closeModal(modalId);
    });
  });

}

let remoteSyncBlurTimerId: ReturnType<typeof setTimeout> | null = null;
export function clearRemoteSyncBlurTimer(): void {
  if (remoteSyncBlurTimerId !== null) {
    clearTimeout(remoteSyncBlurTimerId);
    remoteSyncBlurTimerId = null;
  }
}

function wireSyncAndNotesEvents(): void {
  // Deferred remote-sync flush on focusout + Notes Drawer DOM events (engine/repo listeners live in events/wire-hooks.ts)
  document.addEventListener('focusout', () => {
    if (!hasPendingRemoteSync() || remoteSyncBlurTimerId !== null) return;
    remoteSyncBlurTimerId = setTimeout(() => {
      remoteSyncBlurTimerId = null;
      flushPendingRemoteSync();
    }, 0);
  }, listenOpts());
  onClick('btn-open-notes', () => {
    if (byId('notes-drawer').hidden) openNotesDrawer();
    else closeModal('notes-drawer');
  });
}

function wireNotesDrawerEvents(): void {
  onClick('btn-close-notes', () => closeModal('notes-drawer'));
  onClick('tab-notes-scratch', () => setNotesTab('scratch'));
  onClick('tab-notes-domain', () => setNotesTab('domain'));
  onClick('tab-notes-diary', () => setNotesTab('diary'));
  onClick('btn-notes-diary-prev', (ev) => shiftDiaryDate(-1, Boolean(ev.shiftKey)));
  onClick('btn-notes-diary-next', (ev) => shiftDiaryDate(1, Boolean(ev.shiftKey)));
  onClick('btn-notes-diary-today', () => setDiaryDate(getActiveDateKey()));
  onChange('notes-diary-date', (inp) => {
    if (isValidIsoDate(inp.value)) setDiaryDate(inp.value);
    else inp.value = getNotesDiaryDateKey();
  });
  onSelectChange('notes-domain-select', (sel) => {
    selectNotesDomain(parseEntityId<DomainId>(sel.value));
  });
  onClick('btn-notes-jump-active', jumpNotesToActiveDomain);
  onTextAreaInput('notes-textarea', (ta) => saveActiveNoteDraft(ta.value));
  onClick('btn-notes-search', () => toggleNotesSearch());
  onInput('notes-search-input', (inp) => {
    setNotesDrawerState({ searchQuery: inp.value });
    renderNotesSearch(false);
  });
  byId('notes-search-results').addEventListener('click', (ev) => {
    const hit = closestFromEvent(ev, '[data-note-hit-key]');
    if (!hit) return;
    const key = parseNoteKey(getData(hit, 'noteHitKey'));
    if (!key) return;
    openNotesSearchHit(key, dataId<DomainId>(hit, 'noteHitDomain'), getData(hit, 'noteHitDate') || '');
  }, listenOpts());
  onClick('btn-notes-stamp', insertScratchStamp);
  onClick('btn-notes-move', moveScratchToActiveDomain);
  onClick('btn-notes-export-md', exportCurrentNoteMd);
  onClick('btn-notes-export-all-md', exportAllNotesMd);

}

function wireGoalStripEvents(): void {
  // Goal / Track Strip & Manager trigger
  onClick('goal-cards-grid', (ev) => {
    const card = closestFromEvent(ev, '[data-goal-id]');
    const nextId = dataId<GoalId>(card, 'goalId');
    if (!nextId || nextId === state.workspace.activeGoalContextId) return;
    activateGoal(nextId, true);
  });
  onClick('btn-manage-goals', () => openGoalManager(false));
  onClick('btn-stage-edit-domains', () => openGoalManager(true));
}

function wireGoalManagerEvents(): void {
  onClick('btn-close-goals', () => closeModal('goal-manager-modal'));
  onClick('btn-gm-view-manage', () => setGoalManagerView('manage'));
  onClick('btn-gm-view-archive', () => setGoalManagerView('archive'));
  onClick('gm-archive-gallery', (ev) => {
    const plateGoalId = dataId<GoalId>(closestFromEvent(ev, '[data-gm-open-plate-goal]'), 'gmOpenPlateGoal');
    if (plateGoalId) openGoalFromArchivePlate(plateGoalId);
  });
  onClick('gm-accent-picker', (ev) => {
    const btn = closestFromEvent(ev, '[data-gm-accent]');
    const accent = getData(btn, 'gmAccent');
    if (isOneOf(GOAL_ACCENT_TOKENS, accent)) setSelectedGoalAccent(accent);
  });
  onClick('btn-gm-companion', () => { const g = getSelectedGoal(); if (g) toggleCompanionTrack(g.id); });
  onClick('btn-gm-open-last-note', () => { const g = getSelectedGoal(); if (g) openGoalLastDomainNote(g.id); });

  onClick('gm-goal-list', (ev) => {
    const tabGoalId = dataId<GoalId>(closestFromEvent(ev, '[data-gm-goal-id]'), 'gmGoalId');
    if (tabGoalId) selectGoalInManager(tabGoalId);
  });

  onClick('btn-gm-new', startNewGoalInManager);
  onClick('gm-new-kind-goal', () => setNewGoalKindInManager('goal'));
  onClick('gm-new-kind-track', () => setNewGoalKindInManager('track'));
  onClick('btn-gm-create-cancel', cancelNewGoalInManager);
  onClick('btn-gm-create-save', createGoalFromModal);
  byId('gm-create-panel').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && eventEl(ev)?.tagName === 'INPUT') {
      ev.preventDefault();
      createGoalFromModal();
    }
  }, listenOpts());

  onClick('gm-edit-kind-goal', () => setSelectedGoalKind('goal'));
  onClick('gm-edit-kind-track', () => setSelectedGoalKind('track'));
  onClick('btn-gm-save', saveSelectedGoalDetails);
  (['gm-edit-name', 'gm-edit-tentative'] as const).forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveSelectedGoalDetails(); }
    }, listenOpts());
  });
  byId('gm-edit-start-date').addEventListener('change', () => {
    const st = byInput('gm-edit-start-date').value;
    const en = byInput('gm-edit-date');
    if (st && en.value && en.value < st) en.value = st;
  }, listenOpts());
  onClick('btn-gm-activate', () => {
    if (!ensureWritable()) return;
    const g = getSelectedGoal();
    if (!g || !activateGoal(g.id, false)) return;
    showToast(`"${g.name}" is now your Active Focus.`);
  });
  onClick('btn-gm-pause', toggleGoalPausePanel);
  onClick('btn-gm-pause-cancel', () => { setGoalManagerState({ pauseOpen: false }); renderGoalManager(false); });
  onClick('btn-gm-pause-confirm', () => pauseSelectedGoal());
  byId('gm-pause-note').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); pauseSelectedGoal(); }
  }, listenOpts());
  onClick('btn-gm-plan', setSelectedGoalPlanned);
  onClick('btn-gm-complete', toggleGoalCompletePanel);
  onClick('btn-gm-complete-cancel', () => { setGoalManagerState({ completeOpen: false }); renderGoalManager(false); });
  onClick('btn-gm-complete-confirm', () => completeSelectedGoal());
  onClick('btn-gm-archive', archiveSelectedGoal);
  onClick('btn-gm-restore', restoreSelectedGoal);
  onClick('btn-gm-delete', deleteSelectedGoal);

  onClick('btn-gm-phase-add', () => {
    if (gm.phaseFormOpen && !gm.editingPhaseId) closeGoalPhaseEditor();
    else openGoalPhaseEditor(null);
  });
  onClick('btn-gm-phase-cancel', closeGoalPhaseEditor);
  onClick('btn-gm-phase-save', saveGoalPhase);
  (['gm-phase-name', 'gm-phase-note'] as const).forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveGoalPhase(); }
    }, listenOpts());
  });
  byId('gm-phase-start').addEventListener('change', () => {
    const st = byInput('gm-phase-start').value;
    const en = byInput('gm-phase-end');
    if (st && en.value && en.value < st) en.value = st;
  }, listenOpts());
  onClick('gm-phases-list', (ev) => {
    const editBtn = closestFromEvent(ev, '[data-gm-edit-phase]');
    const editPhaseId = dataId<PhaseId>(editBtn, 'gmEditPhase');
    if (editPhaseId) { openGoalPhaseEditor(editPhaseId); return; }
    const delBtn = closestFromEvent(ev, '[data-gm-delete-phase]');
    const delPhaseId = dataId<PhaseId>(delBtn, 'gmDeletePhase');
    if (delPhaseId) deleteGoalPhase(delPhaseId);
  });

  onClick('btn-gm-cycle-add', () => {
    if (gm.cycleFormOpen && !gm.editingCycleId) closeTrackCycleEditor();
    else openTrackCycleEditor(null);
  });
  onClick('btn-gm-cycle-cancel', closeTrackCycleEditor);
  onClick('btn-gm-cycle-save', saveTrackCycle);
  (['gm-cycle-name', 'gm-cycle-target-days', 'gm-cycle-target-blocks'] as const).forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveTrackCycle(); }
    }, listenOpts());
  });
  byId('gm-cycle-start').addEventListener('change', () => {
    const st = byInput('gm-cycle-start').value;
    const en = byInput('gm-cycle-end');
    if (st && en.value && en.value < st) en.value = st;
  }, listenOpts());
  onClick('btn-gm-cycle-close-cancel', () => { setGoalManagerState({ closingCycleId: null }); renderGoalManager(false); });
  onClick('btn-gm-cycle-close-confirm', () => { if (gm.closingCycleId) closeTrackCycle(gm.closingCycleId); });
  onClick('gm-cycles-list', (ev) => {
    const target = eventEl(ev);
    if (!target) return;
    const closeCycleId = dataId<CycleId>(closestEl(target, '[data-gm-close-cycle]'), 'gmCloseCycle');
    if (closeCycleId) { openCloseTrackCyclePanel(closeCycleId); return; }
    const editCycleId = dataId<CycleId>(closestEl(target, '[data-gm-edit-cycle]'), 'gmEditCycle');
    if (editCycleId) { openTrackCycleEditor(editCycleId); return; }
    const delCycleId = dataId<CycleId>(closestEl(target, '[data-gm-delete-cycle]'), 'gmDeleteCycle');
    if (delCycleId) deleteTrackCycle(delCycleId);
  });

  onClick('btn-gm-add-posture', () => {
    setGoalManagerState({ addDomainPosture: gm.addDomainPosture === 'seated' ? 'standing' : 'seated' });
    byId('btn-gm-add-posture').textContent = gm.addDomainPosture === 'standing' ? 'Standing' : 'Seated';
  });
  onClick('btn-gm-add-domain', addDomainToSelectedGoal);
  byId('gm-add-domain-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); addDomainToSelectedGoal(); }
  }, listenOpts());

  onClick('gm-domain-list', (ev) => {
    const target = eventEl(ev);
    const g = getSelectedGoal();
    if (!target || !g) return;
    const postDomId = dataId<DomainId>(closestEl(target, '[data-gm-toggle-posture]'), 'gmTogglePosture');
    if (postDomId) { toggleDomainPosture(g.id, postDomId); return; }
    const startRenId = dataId<DomainId>(closestEl(target, '[data-gm-start-rename]'), 'gmStartRename');
    if (startRenId) { startDomainRename(startRenId); return; }
    const saveRenId = dataId<DomainId>(closestEl(target, '[data-gm-save-rename]'), 'gmSaveRename');
    if (saveRenId) { saveDomainRename(saveRenId); return; }
    const cancelRenId = dataId<DomainId>(closestEl(target, '[data-gm-cancel-rename]'), 'gmCancelRename');
    if (cancelRenId) { cancelDomainRename(cancelRenId); return; }
    const arcDomId = dataId<DomainId>(closestEl(target, '[data-gm-archive-domain]'), 'gmArchiveDomain');
    if (arcDomId) archiveDomain(g.id, arcDomId);
  });

  byId('gm-domain-list').addEventListener('keydown', (ev) => {
    const inp = closestFromEvent(ev, '[data-gm-rename-input]');
    const domId = dataId<DomainId>(inp, 'gmRenameInput');
    if (!domId) return;
    if (ev.key === 'Enter') { ev.preventDefault(); saveDomainRename(domId); }
    else if (ev.key === 'Escape') {
      ev.stopPropagation();
      cancelDomainRename(domId);
    }
  }, listenOpts());

  onClick('gm-archived-domains', (ev) => {
    const resBtn = closestFromEvent(ev, '[data-gm-restore-domain]');
    const restoreDomId = dataId<DomainId>(resBtn, 'gmRestoreDomain');
    const g = getSelectedGoal();
    if (restoreDomId && g) restoreDomain(g.id, restoreDomId);
  });
}

function bindDurationInput(id: DomInputId, isFocus: boolean): void {
  const inp = byInput(id);
  const apply = (val: number): boolean => isFocus
    ? setDurations(val, state.config.restMin)
    : setDurations(state.config.focusMin, val, { preserveStaged: true });
  inp.addEventListener('change', () => {
    const raw = inp.value.trim();
    apply(raw === '' ? NaN : Number(raw));
  }, listenOpts());
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') inp.blur(); }, listenOpts());
}

function wireStageAndTimerEvents(): void {
  // Stage bar & lifecycle phase controls
  onClick('btn-back-to-focus', returnToFocusView);
  onClick('btn-take-rest', takeStandaloneRest);
  onClick('btn-toggle-intervals', () => {
    toggleFocusDrawer('intervalsOpen');
    renderDurations();
  });
  onClick('btn-focus-mode', () => setFocusMode(!shellUi.focusMode));
  for (const id of ['focus-hero-canvas', 'rest-clock-bar'] as const) {
    const node = byId(id);
    node.addEventListener('animationend', (ev) => {
      if (ev.target === node && ev.animationName === 'stage-morph-hero') {
        node.classList.remove('is-morphing');
      }
    }, listenOpts());
  }

  // Focus & Rest timer controls
  onClick('btn-start-pause', toggleTimer);
  onClick('btn-focus-done', handleFocusDoneClick);
  onClick('btn-rest-start-pause', toggleTimer);
  onClick('btn-rest-done', finishCurrentPhase);
  onClick('btn-reset', () => resetTimer());
  onClick('btn-rest-reset', () => resetTimer());

  onClick('btn-nudge-minus', () => stepFocus(-1));
  onClick('btn-nudge-plus', () => stepFocus(1));
  onClick('btn-rest-nudge-minus', () => stepRest(-1));
  onClick('btn-rest-nudge-plus', () => stepRest(1));
  onClick('btn-focus-dec', () => stepDefaultFocus(-1));
  onClick('btn-focus-inc', () => stepDefaultFocus(1));
  onClick('btn-rest-dec', () => stepRest(-1));
  onClick('btn-rest-inc', () => stepRest(1));
  bindDurationInput('input-focus-min', true);
  bindDurationInput('input-rest-min', false);

  onClick('preset-strip', (ev) => {
    const btn = closestFromEvent(ev, '[data-preset-focus]');
    if (btn) setDurations(Number(getData(btn, 'presetFocus')), Number(getData(btn, 'presetRest')));
  });
  onClick('btn-end-overtime', () => setTimerEndBehavior('overtime'));
  onClick('btn-end-auto', () => setTimerEndBehavior('auto'));
  onChange('chk-auto-rest', (cb) => setAutoRest(cb.checked));

  // Rest rituals & optional 1-5 rating
  onClick('rest-rating-pills', (ev) => {
    const btn = closestFromEvent(ev, '[data-rest-rating]');
    if (btn) setSessionRating(0, Number(getData(btn, 'restRating')), getRestRatingDayKey());
  });
  onClick('btn-toggle-rest-list', () => {
    toggleFocusDrawer('restListOpen');
    renderRestView();
  });
  onClick('btn-shuffle-rest', shuffleRestActivity);
  onClick('btn-stage-edit-rituals', () => openSettingsModal('prefs', '#settings-ritual-add-title'));
  onChange('chk-rest-done', (cb) => setRestActivityDone(cb.checked));
  onClick('rest-options-list', (ev) => {
    const opt = closestFromEvent(ev, '[data-rest-idx]');
    if (!opt) return;
    const maxIdx = Math.max(0, getRestActivities(state).length - 1);
    setFocusUiState({ restListOpen: false });
    selectRestActivity(clampInt(getData(opt, 'restIdx'), 0, maxIdx, 0));
  });

  // Focus Domain, Block Intent & Posture
  onClick('domain-chips', (ev) => {
    const chip = closestFromEvent(ev, '[data-domain-id]');
    const chipDomId = dataId<DomainId>(chip, 'domainId');
    if (chipDomId) selectDomain(chipDomId);
  });

  const intentInp = byInput('input-intent');
  intentInp.addEventListener('input', () => setIntentText(intentInp.value, false), listenOpts());
  intentInp.addEventListener('blur', () => flushActiveFocusContext(), listenOpts());
  intentInp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') intentInp.blur(); }, listenOpts());

  onClick('btn-posture-pill', () => setPosture(state.local.posture === 'seated' ? 'standing' : 'seated'));
}

let focusHeadlineDirty = false;
let focusHeadlineDateKey: IsoDateKey | null = null;
export function resetFocusHeadlineDirty(): void {
  focusHeadlineDirty = false;
  focusHeadlineDateKey = null;
}
function syncFocusHeadlineCommitted(): void {
  if (!focusHeadlineDirty || (focusHeadlineDateKey ? hasPendingDayHeadline(focusHeadlineDateKey) : hasPendingDayHeadline())) return;
  focusHeadlineDirty = false;
  const inp = byInput('input-day-headline');
  const st = byId('day-headline-status');
  if (!inp || !st) return;
  const val = String(inp.value || '').trim().slice(0, 300);
  st.textContent = val ? 'Saved' : '';
}

export function handleSessionRatingOrDeleteClick(target: Element): boolean {
  if (!target) return false;
  const pickBtn = closestEl(target, '[data-pick-session-rating]');
  if (pickBtn) {
    const idx = Number(getData(pickBtn, 'sessionIdx'));
    const val = Number(getData(pickBtn, 'pickSessionRating'));
    if (Number.isInteger(idx) && idx >= 0) setSessionRating(idx, val);
    return true;
  }
  const delBtn = closestEl(target, '[data-del-session-idx]');
  if (delBtn) {
    const idx = Number(getData(delBtn, 'delSessionIdx'));
    if (Number.isInteger(idx) && idx >= 0) handleSessionDeleteClick(idx, getData(delBtn, 'delSessionKey') || '');
    return true;
  }
  return false;
}

function wireGuardrailsAndLogEvents(): void {
  // Unified Right Panel (Restart, Collapse/Expand, Posture, Checklist, Sleep) & Floor
  onClick('btn-open-recovery', openRecoveryModal);
  onClick('btn-rail-toggle', toggleRailExpanded);
  onClick('btn-posture-seated', () => setPosture('seated'));
  onClick('btn-posture-standing', () => setPosture('standing'));
  onClick('btn-open-floor-rhythm', () => openSettingsModal('prefs', '#btn-floor-unit-blocks'));
  onClick('btn-floor-reset-today', resetTodayFloorPin);
  onClick('btn-floor-dec', () => adjustFloor(-1));
  onClick('btn-floor-inc', () => adjustFloor(1));

  byId('friction-list').addEventListener('change', (ev) => {
    const cb = closestFromEventAs(ev, '[data-friction-id]', HTMLInputElement);
    const ruleId = dataId<RuleId>(cb, 'frictionId');
    if (cb && ruleId) toggleFrictionRule(ruleId, cb.checked);
  }, listenOpts());

  onClick('btn-friction-toggle', () => {
    toggleFocusDrawer('frictionExpanded');
    renderGuardrails();
  });

  onClick('btn-toggle-nap', toggleNapFree);

  onClick('btn-toggle-groggy', () => {
    const card = byId('groggy-rescue');
    const btn = byId('btn-toggle-groggy');
    const hidden = !card.hidden;
    card.hidden = hidden;
    byId('groggy-label').textContent = hidden ? `${getVoiceCopy(state.config.voice).drowsyShow} ▾` : 'Hide ▴';
    btn.classList.toggle('is-open', !hidden);
    btn.setAttribute('aria-expanded', String(!hidden));
  });

  // Today's Session Log: Manual Quick-Log, inline 1-5 rating, 2-tap remove & 1-line Day Headline
  onClick('btn-open-manual-log', () => openManualLogModal());
  onClick('ledger-grid', (ev) => {
    const openDk = dataDateKey(closestFromEvent(ev, '[data-open-plan-date]'), 'openPlanDate');
    if (openDk) openPlanForDate(openDk, 'day');
  });

  onClick('session-log-list', (ev) => {
    const target = eventEl(ev);
    if (!target) return;
    const rateBtn = closestEl(target, '[data-rate-session-key]');
    const k = getData(rateBtn, 'rateSessionKey');
    if (k) {
      clearSessionDeleteArm();
      toggleFocusRatingSessionKey(k);
      renderSessionLog();
      return;
    }
    handleSessionRatingOrDeleteClick(target);
  });

  const dayHeadInp = byInput('input-day-headline');
  focusHeadlineDateKey = null;
  focusHeadlineDirty = false;
  unsubFocusHeadlineCommit = storage.onStateCommit('focus-headline', syncFocusHeadlineCommitted);
  const saveDayHeadline = (immediate: boolean): void => {
    const mode = storage.getMode();
    if (mode === 'readonly' || mode === 'init') return;
    const key = focusHeadlineDateKey || getActiveDateKey();
    const val = dayHeadInp.value.trim().slice(0, 300);
    const prev = state.days[key]?.headline || '';
    if (prev === val && (!focusHeadlineDirty || !hasPendingDayHeadline(key))) {
      focusHeadlineDirty = false;
      byId('day-headline-status').textContent = prev ? 'Saved' : '';
      return;
    }
    if (prev === val && !immediate) {
      clearPendingDayHeadline(key);
      focusHeadlineDirty = false;
      byId('day-headline-status').textContent = prev ? 'Saved' : '';
      return;
    }
    focusHeadlineDirty = !immediate;
    byId('day-headline-status').textContent = val ? (immediate ? 'Saved' : 'Saving…') : '';
    const scheduled = scheduleDayHeadlineSave(key, val, {
      immediate,
      onCommitted: (ok) => {
        if (!ok) {
          focusHeadlineDirty = false;
          byId('day-headline-status').textContent = (state.days[key]?.headline || '') ? 'Saved' : '';
        } else if (!immediate && storage.getMode() !== 'idb') {
          syncFocusHeadlineCommitted();
        }
      }
    });
    if (!scheduled) {
      focusHeadlineDirty = false;
      byId('day-headline-status').textContent = prev ? 'Saved' : '';
    }
  };
  dayHeadInp.addEventListener('focus', () => { focusHeadlineDateKey = getActiveDateKey(); }, listenOpts());
  dayHeadInp.addEventListener('input', () => saveDayHeadline(false), listenOpts());
  dayHeadInp.addEventListener('blur', () => {
    const prevKey = focusHeadlineDateKey;
    saveDayHeadline(true);
    focusHeadlineDateKey = null;
    focusHeadlineDirty = false;
    if (prevKey && prevKey !== activeDateKey) {
      const todayHeadline = state.days[activeDateKey]?.headline || '';
      dayHeadInp.value = todayHeadline;
      byId('day-headline-status').textContent = todayHeadline ? 'Saved' : '';
    }
  }, listenOpts());
  dayHeadInp.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveDayHeadline(true); dayHeadInp.blur(); }
  }, listenOpts());

}

function wireFooterModalTriggers(): void {
  onClick('btn-open-settings', () => openSettingsModal('prefs'));
  onClick('btn-open-guide', () => openSettingsModal('guide'));
  onClick('btn-open-data', () => openDataModal(false));
}

function wireManualLogEvents(): void {
  onClick('btn-close-manual-log', () => closeModal('manual-log-modal'));
  onClick('btn-ml-cancel', () => closeModal('manual-log-modal'));
  onSelectChange('ml-goal-select', (sel) => {
    const parsedGoalId = parseEntityId<GoalId>(sel.value);
    const g = parsedGoalId ? findGoalById(parsedGoalId) : null;
    if (!g || isGoalTerminal(g)) return;
    const firstDom = getActiveDomains(g)[0];
    setManualLogTarget({
      goalId: g.id,
      ...(firstDom ? { domainId: firstDom.id, posture: firstDom.defaultPosture } : {})
    });
    renderManualLogModal();
  });
  onClick('ml-domain-chips', (ev) => {
    const chip = closestFromEvent(ev, '[data-ml-domain-id]');
    const domId = dataId<DomainId>(chip, 'mlDomainId');
    if (!domId) return;
    const rawGoalId = mlUi.goalId || parseEntityId<GoalId>(bySelect('ml-goal-select').value);
    const rawGoal = rawGoalId ? findGoalById(rawGoalId) : null;
    const g = (rawGoal && !isGoalTerminal(rawGoal)) ? rawGoal : getActiveGoal();
    const dom = findDomainById(g.id, domId);
    if (!dom || dom.archived) return;
    setManualLogTarget({ goalId: g.id, domainId: dom.id, posture: dom.defaultPosture });
    renderManualLogModal();
  });
  onClick('ml-dur-presets', (ev) => {
    const btn = closestFromEvent(ev, '[data-ml-preset-min]');
    if (!btn) return;
    setManualLogTarget({ minutes: clampInt(getData(btn, 'mlPresetMin'), 1, 180, 25) });
    byInput('ml-minutes').value = String(mlUi.minutes);
    syncManualLogControls();
  });
  onInput('ml-minutes', (inp) => {
    const n = Number(inp.value);
    if (Number.isInteger(n) && n >= 1 && n <= 180) {
      setManualLogTarget({ minutes: n });
      syncManualLogControls();
    }
  });
  onClick('ml-posture-seated', () => { setManualLogTarget({ posture: 'seated' }); syncManualLogControls(); });
  onClick('ml-posture-standing', () => { setManualLogTarget({ posture: 'standing' }); syncManualLogControls(); });
  onClick('ml-rating-pills', (ev) => {
    const btn = closestFromEvent(ev, '[data-ml-rating]');
    if (!btn) return;
    const n = clampInt(getData(btn, 'mlRating'), 1, 5, 0);
    if (isValidRating(n)) {
      setManualLogTarget({ rating: mlUi.rating === n ? null : n });
      syncManualLogControls();
    }
  });
  onClick('btn-ml-save', saveManualLog);
  byId('ml-minutes').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  }, listenOpts());
  byId('ml-intent').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  }, listenOpts());
  byId('ml-time').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  }, listenOpts());
}

function wireSettingsModalEvents(): void {
  onClick('btn-close-settings', () => closeModal('settings-modal'));
  onClick('tab-settings-prefs', () => setSettingsTab('prefs'));
  onClick('tab-settings-guide', () => setSettingsTab('guide'));
  onClick('btn-voice-calm', () => setAppVoice('calm'));
  onClick('btn-voice-direct', () => setAppVoice('direct'));
  onClick('btn-rail-auto', () => setRailState('auto'));
  onClick('btn-rail-open', () => setRailState('open'));
  onClick('btn-rail-collapsed', () => setRailState('collapsed'));
  onChange('chk-mod-posture', (cb) => setRailModule('posture', cb.checked));
  onChange('chk-mod-cues', (cb) => setRailModule('cues', cb.checked));
  onChange('chk-mod-sleep', (cb) => setRailModule('sleep', cb.checked));
  onChange('chk-rest-rating-prompt', (cb) => setRestRatingPrompt(cb.checked));
  onClick('btn-floor-unit-blocks', () => setFloorUnit('blocks'));
  onClick('btn-floor-unit-minutes', () => setFloorUnit('minutes'));
  onClick('btn-mode-calc-explicit', () => setFloorModeCalc('explicit'));
  onClick('btn-mode-calc-relative', () => setFloorModeCalc('relative'));
  onClick('settings-floor-modes-grid', (ev) => {
    const btn = closestFromEventAs(ev, '[data-floor-mode-step]', HTMLButtonElement);
    const modeKey = getData(btn, 'floorModeStep');
    if (btn && !btn.disabled && isOneOf(DAY_MODES, modeKey)) stepDefaultFloorMode(modeKey, Number(getData(btn, 'floorStepDelta')));
  });
  onClick('settings-week-rhythm-grid', (ev) => {
    const btn = closestFromEventAs(ev, '[data-floor-week-day]', HTMLButtonElement);
    const dowKey = getData(btn, 'floorWeekDay');
    if (btn && !btn.disabled && isOneOf(WEEKDAY_KEYS, dowKey)) cycleDefaultWeekdayMode(dowKey);
  });
  onClick('btn-reset-week-rhythm', resetDefaultWeekRhythm);
  onClick('btn-toggle-settings-seasons', () => toggleSettingsAccordion('seasons'));
  onClick('btn-season-add', () => openRhythmSeasonForm(null));
  onClick('btn-season-clone', cloneCurrentRhythmIntoSeasonForm);
  onClick('btn-season-save', saveRhythmSeason);
  onClick('btn-season-cancel', closeRhythmSeasonForm);
  onClick('btn-season-unit-blocks', () => setSeasonDraftUnit('blocks'));
  onClick('btn-season-unit-minutes', () => setSeasonDraftUnit('minutes'));
  onClick('btn-season-calc-explicit', () => setSeasonDraftModeCalc('explicit'));
  onClick('btn-season-calc-relative', () => setSeasonDraftModeCalc('relative'));
  onClick('season-modes-grid', (ev) => {
    const btn = closestFromEventAs(ev, '[data-floor-mode-step]', HTMLButtonElement);
    const modeKey = getData(btn, 'floorModeStep');
    if (btn && !btn.disabled && isOneOf(DAY_MODES, modeKey)) stepSeasonDraftMode(modeKey, Number(getData(btn, 'floorStepDelta')));
  });
  onChange('chk-season-custom-week', (cb) => setSeasonDraftCustomWeek(cb.checked));
  onClick('season-week-grid', (ev) => {
    const btn = closestFromEventAs(ev, '[data-floor-week-day]', HTMLButtonElement);
    const dowKey = getData(btn, 'floorWeekDay');
    if (btn && !btn.disabled && isOneOf(WEEKDAY_KEYS, dowKey)) cycleSeasonDraftWeekday(dowKey);
  });
  onClick('settings-seasons-list', (ev) => {
    const editBtn = closestFromEvent(ev, '[data-season-edit]');
    const editSeaId = dataId<SeasonId>(editBtn, 'seasonEdit');
    if (editSeaId) { openRhythmSeasonForm(editSeaId); return; }
    const delBtn = closestFromEvent(ev, '[data-season-del]');
    const delSeaId = dataId<SeasonId>(delBtn, 'seasonDel');
    if (delSeaId) deleteRhythmSeason(delSeaId);
  });
  byId('season-start-input').addEventListener('change', () => {
    const st = byInput('season-start-input').value;
    const en = byInput('season-end-input');
    if (st && (!en.value || en.value < st)) en.value = st;
  }, listenOpts());
  (['season-name-input', 'season-note-input'] as const).forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveRhythmSeason(); }
    }, listenOpts());
  });

  onClick('settings-day-presets', (ev) => {
    const btn = closestFromEventAs(ev, '[data-day-rhythm-preset]', HTMLButtonElement);
    const presetId = btn && !btn.disabled ? getData(btn, 'dayRhythmPreset') : undefined;
    if (presetId) applyDayRhythmPreset(presetId);
  });
  onSelectChange('settings-day-start', (sel) => { setDayRhythm({ dayStartMin: Number(sel.value) }); });
  onSelectChange('settings-day-end', (sel) => { setDayRhythm({ dayEndMin: Number(sel.value) }); });
  onSelectChange('settings-day-cutoff', (sel) => { setDayRhythm({ dayCutoffMin: Number(sel.value) }); });
  onClick('btn-text-scale-dec', () => stepTextScale(-1));
  onClick('btn-text-scale-reset', () => setTextScale(100));
  onClick('btn-text-scale-inc', () => stepTextScale(1));
  byId('settings-craft-list').addEventListener('change', (ev) => {
    const inp = closestFromEventAs(ev, '[data-craft-key]', HTMLInputElement);
    const craftKey = getData(inp, 'craftKey');
    if (inp && isOneOf(DESIGN_CRAFT_KEYS, craftKey)) setDesignCraft(craftKey, inp.checked);
  }, listenOpts());
  onClick('btn-toggle-settings-rituals', () => toggleSettingsAccordion('rituals'));
  onClick('btn-toggle-settings-cues', () => toggleSettingsAccordion('cues'));
  onClick('btn-rituals-reset-default', resetRestActivitiesToDefault);
  onClick('btn-rituals-add', addRestRitualFromSettings);
  for (const id of ['settings-ritual-add-title', 'settings-ritual-add-desc'] as const) {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        addRestRitualFromSettings();
      }
    }, listenOpts());
  }
  byId('settings-rituals-list').addEventListener('click', (ev) => {
    const target = eventEl(ev);
    if (!target) return;
    const editRitId = dataId<RestActivityId>(closestEl(target, '[data-ritual-edit]'), 'ritualEdit');
    if (editRitId) {
      startSettingsRowEdit({ uiKey: 'editingRestId', id: editRitId }, 'settings-rituals-list', 'data-ritual-title-input');
      return;
    }
    const saveRitId = dataId<RestActivityId>(closestEl(target, '[data-ritual-save]'), 'ritualSave');
    if (saveRitId) { saveRestRitualEdit(saveRitId); return; }
    const cancelRitId = dataId<RestActivityId>(closestEl(target, '[data-ritual-cancel]'), 'ritualCancel');
    if (cancelRitId) {
      cancelSettingsRowEdit('editingRestId', cancelRitId, 'settings-rituals-list', 'data-ritual-edit');
      return;
    }
    const moveBtn = closestEl(target, '[data-ritual-move]');
    const moveRitId = dataId<RestActivityId>(moveBtn, 'ritualMove');
    if (moveBtn && moveRitId) {
      const dir = Number(getData(moveBtn, 'ritualDir'));
      if (mutateRestActivities((list) => swapListItem(list, moveRitId, dir))) {
        focusMovedRowControl('settings-rituals-list', 'data-ritual-move', 'data-ritual-dir', 'data-ritual-edit', moveRitId, dir);
      }
      return;
    }
    const delRitId = dataId<RestActivityId>(closestEl(target, '[data-ritual-del]'), 'ritualDel');
    if (delRitId) deleteSettingsRowAndFocus(delRitId, () => getRestActivities(state), deleteRestActivity, 'settings-rituals-list', 'data-ritual-edit', 'settings-ritual-add-title');
  }, listenOpts());
  byId('settings-rituals-list').addEventListener('keydown', (ev) => {
    const target = eventEl(ev);
    if (!target) return;
    const tInp = closestEl(target, '[data-ritual-title-input]');
    const dInp = closestEl(target, '[data-ritual-desc-input]');
    if (!tInp && !dInp) return;
    const id = tInp ? dataId<RestActivityId>(tInp, 'ritualTitleInput') : dataId<RestActivityId>(dInp, 'ritualDescInput');
    if (!id) return;
    if (ev.key === 'Enter') { ev.preventDefault(); saveRestRitualEdit(id); }
    else if (ev.key === 'Escape') {
      ev.stopPropagation();
      cancelSettingsRowEdit('editingRestId', id, 'settings-rituals-list', 'data-ritual-edit');
    }
  }, listenOpts());

  onClick('btn-cues-preset-calm', () => applyFrictionPreset('calm'));
  onClick('btn-cues-preset-direct', () => applyFrictionPreset('direct'));
  onClick('btn-cues-reset-default', () => applyFrictionPreset('default'));
  onClick('btn-cues-add', addCueItemFromSettings);
  byId('settings-cue-add-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); addCueItemFromSettings(); }
  }, listenOpts());
  byId('settings-cues-list').addEventListener('click', (ev) => {
    const target = eventEl(ev);
    if (!target) return;
    const editCueId = dataId<RuleId>(closestEl(target, '[data-cue-edit]'), 'cueEdit');
    if (editCueId) {
      startSettingsRowEdit({ uiKey: 'editingRuleId', id: editCueId }, 'settings-cues-list', 'data-cue-input');
      return;
    }
    const saveCueId = dataId<RuleId>(closestEl(target, '[data-cue-save]'), 'cueSave');
    if (saveCueId) { saveCueEdit(saveCueId); return; }
    const cancelCueId = dataId<RuleId>(closestEl(target, '[data-cue-cancel]'), 'cueCancel');
    if (cancelCueId) {
      cancelSettingsRowEdit('editingRuleId', cancelCueId, 'settings-cues-list', 'data-cue-edit');
      return;
    }
    const moveBtn = closestEl(target, '[data-cue-move]');
    const moveCueId = dataId<RuleId>(moveBtn, 'cueMove');
    if (moveBtn && moveCueId) {
      const dir = Number(getData(moveBtn, 'cueDir'));
      if (mutateFrictionRules((list) => swapListItem(list, moveCueId, dir))) {
        focusMovedRowControl('settings-cues-list', 'data-cue-move', 'data-cue-dir', 'data-cue-edit', moveCueId, dir);
      }
      return;
    }
    const delCueId = dataId<RuleId>(closestEl(target, '[data-cue-del]'), 'cueDel');
    if (delCueId) deleteSettingsRowAndFocus(delCueId, () => getFrictionRules(state), deleteFrictionRule, 'settings-cues-list', 'data-cue-edit', 'settings-cue-add-input');
  }, listenOpts());
  byId('settings-cues-list').addEventListener('keydown', (ev) => {
    const inp = closestFromEvent(ev, '[data-cue-input]');
    const cueId = dataId<RuleId>(inp, 'cueInput');
    if (!cueId) return;
    if (ev.key === 'Enter') { ev.preventDefault(); saveCueEdit(cueId); }
    else if (ev.key === 'Escape') {
      ev.stopPropagation();
      cancelSettingsRowEdit('editingRuleId', cueId, 'settings-cues-list', 'data-cue-edit');
    }
  }, listenOpts());

}

function wireRecoveryModalEvents(): void {
  onClick('btn-close-recovery', () => closeModal('recovery-modal'));
  onClick('btn-launch-10m', () => launchRecoverySprint(10, byInput('input-recovery-intent').value));
  onClick('btn-launch-15m', () => launchRecoverySprint(15, byInput('input-recovery-intent').value));
  const recIntentInp = byInput('input-recovery-intent');
  recIntentInp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') recIntentInp.blur(); }, listenOpts());
}

function wireDataModalEvents(): void {
  onClick('btn-close-data', () => closeModal('data-modal'));
  onClick('btn-export-csv', () => { void exportCsv(); });
  onClick('btn-copy-diagnostics', () => { void copyDiagnostics(); });
  onClick('btn-copy-json', () => { void copyBackupJson(); });
  onClick('btn-paste-json', () => toggleDataPasteDrawer());
  onClick('btn-paste-backup-cancel', () => toggleDataPasteDrawer(false));
  onClick('btn-paste-backup-apply', () => { void applyBackupJsonText(byTextArea('input-paste-backup').value); });
  onClick('btn-export', exportBackup);
  onClick('btn-import', triggerBackupImportFile);
  onChange('input-import-file', (inp) => { importBackup(inp.files?.[0]); inp.value = ''; });

}

function wireGlobalLifecycleEvents(): void {
  // Global keyboard handler: WAI-ARIA tablists, Modal Tab Focus Trap, Esc & shortcuts
  document.addEventListener('keydown', (ev) => {
    const tab = closestFromEventAs(ev, '[role="tab"]', HTMLElement);
    const list = tab ? closestEl(tab, '[role="tablist"]') : null;
    if (tab && list) {
      const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]')).filter((t) => !('disabled' in t && Boolean(t.disabled)) && !t.hidden);
      if (tabs.length >= 2) {
        const idx = tabs.indexOf(tab);
        let nextIdx = -1;
        if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx >= 0) {
          ev.preventDefault();
          tabs[nextIdx]?.focus();
          tabs[nextIdx]?.click();
          return;
        }
      }
    }

    const openModalEl = getOpenModal();
    if (openModalEl && ev.key === 'Tab') {
      const nodes = getVisibleFocusables(openModalEl);
      if (nodes.length === 0) {
        ev.preventDefault();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!first || !last) return;
      if (!openModalEl.contains(document.activeElement)) {
        ev.preventDefault();
        (ev.shiftKey ? last : first).focus();
      } else if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
      return;
    }

    if (ev.key === 'Escape') {
      if (openModalEl && openModalEl.id === 'notes-drawer' && notesUi.searchOpen) {
        toggleNotesSearch(false);
      } else if (openModalEl && openModalEl.id === 'goal-manager-modal' && gm.renamingDomainId) {
        cancelDomainRename(gm.renamingDomainId);
      } else if (openModalEl && openModalEl.id === 'goal-manager-modal' && (gm.creating || gm.pauseOpen || gm.completeOpen || gm.phaseFormOpen || gm.cycleFormOpen || gm.closingCycleId)) {
        setGoalManagerState({ creating: false });
        resetGmSubpanels();
        renderGoalManager(false);
      } else if (openModalEl && openModalEl.id === 'goal-manager-modal' && gm.confirmDeleteId) {
        setGoalManagerState({ confirmDeleteId: null });
        renderGoalManager(false);
      } else if (openModalEl && openModalEl.id === 'goal-manager-modal' && gm.viewMode === 'archive') {
        setGoalManagerView('manage');
      } else if (openModalEl && openModalEl.id === 'settings-modal' && settingsUi.tab !== 'guide' && (settingsUi.editingRestId || settingsUi.editingRuleId || settingsUi.seasonFormOpen)) {
        if (settingsUi.seasonFormOpen) closeRhythmSeasonForm();
        else if (settingsUi.editingRestId) cancelSettingsRowEdit('editingRestId', settingsUi.editingRestId, 'settings-rituals-list', 'data-ritual-edit');
        else if (settingsUi.editingRuleId) cancelSettingsRowEdit('editingRuleId', settingsUi.editingRuleId, 'settings-cues-list', 'data-cue-edit');
      } else if (openModalEl && openModalEl.id === 'data-modal' && dataUi.pasteOpen) {
        toggleDataPasteDrawer(false);
      } else if (openModalEl) { if (isOneOf(MODAL_IDS, openModalEl.id)) closeModal(openModalEl.id); }
      else if (shellUi.activeView === 'plan' && planUi.eventFormOpen) closeCalendarEventEditor();
      else if (shellUi.activeView === 'plan' && planUi.sketchFormOpen) closePlanSketchEditor();
      else if (shellUi.activeView === 'plan' && planUi.rhythmOpen) togglePlanRhythmPicker(false);
      else if (shellUi.activeView === 'plan' && planUi.stampMode) { setPlanUiState({ stampMode: null }); renderPlanView(); }
      else if (shellUi.activeView === 'plan' && planUi.toolsOpen) { togglePlanTools(false); }
      else if (shellUi.activeView === 'plan' && focusUi.confirmDeleteSessionKey) {
        clearSessionDeleteArm();
        renderPlanView();
      }
      else if (shellUi.activeView === 'plan' && planUi.selectedBlockId) { setPlanUiState({ selectedBlockId: null }); renderPlanView(); }
      else if (shellUi.activeView === 'plan' || shellUi.activeView === 'insights') { flushPendingDayHeadline(true); setWorkspaceView('focus'); }
      else if (focusUi.intervalsOpen) { setFocusUiState({ intervalsOpen: false }); renderDurations(); }
      else if (focusUi.restListOpen) { setFocusUiState({ restListOpen: false }); renderRestView(); }
      else if (focusUi.daylineComposerOpen) { closeDaylineComposer(); }
      else if (focusUi.confirmDeleteSessionKey || focusUi.ratingSessionKey) {
        clearSessionDeleteArm();
        setFocusUiState({ ratingSessionKey: null });
        renderSessionLog();
      }
      else if (focusUi.daylineSelectedId) { setFocusUiState({ daylineSelectedId: null }); renderTodayDayline(); }
      else if (shellUi.focusMode) setFocusMode(false);
      return;
    }

    const targetEl = eventEl(ev);
    const tag = targetEl?.tagName || '';
    if (ev.repeat || (targetEl instanceof HTMLElement && targetEl.isContentEditable) || ev.ctrlKey || ev.metaKey || ev.altKey || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || openModalEl) return;
    if (ev.key === 'n' || ev.key === 'N') {
      ev.preventDefault();
      openNotesDrawer();
      return;
    }
    if (shellUi.activeView !== 'focus') return;
    if (ev.code === 'Space') {
      if (ev.defaultPrevented || tag === 'BUTTON' || tag === 'A' || targetEl?.getAttribute('role') === 'button') return;
      ev.preventDefault();
      toggleTimer();
    } else if (ev.key === 'd' || ev.key === 'D') {
      if (getTimer().phase === 'focus') {
        if (isTimerIdle()) return;
        ev.preventDefault();
        const evRes = evaluateFocusFinish();
        if (!evRes.canLog) {
          const minSec = evRes.minLogSec;
          const minLbl = minSec % 60 === 0
            ? `${minSec / 60}m`
            : `${Math.floor(minSec / 60)}m ${minSec % 60}s`;
          const ratioNote = minSec > TIMER_MIN_LOG_SEC ? ` (${Math.round(TIMER_MIN_RATIO * 100)}%)` : '';
          showToast(`Focus at least ${minLbl}${ratioNote} before marking Done.`);
          return;
        }
        handleFocusDoneClick();
      } else {
        ev.preventDefault();
        if (isTimerIdle()) returnToFocusView();
        else finishCurrentPhase();
      }
    } else if (ev.key === 'f' || ev.key === 'F') {
      ev.preventDefault();
      setFocusMode(!shellUi.focusMode);
    } else if (ev.key === 'r' || ev.key === 'R') {
      if ((isTimerIdle() && !isRecoveryMode()) || isTimerOvertime()) return;
      ev.preventDefault();
      resetTimer();
    }
  }, listenOpts());

  let lastResumeAt = 0;
  let staleWakeTimerId: ReturnType<typeof setTimeout> | null = null;
  const clearStaleWakeTimer = (): void => {
    if (staleWakeTimerId !== null) {
      clearTimeout(staleWakeTimerId);
      staleWakeTimerId = null;
    }
  };
  const warmRunningChimeAudio = (): void => {
    if (!document.hidden && isTimerRunning() && state.device.chime) ensureAudioCtx();
  };
  const handleAppResume = (): void => {
    if (document.hidden) return;
    const now = Date.now();
    if ((now - lastResumeAt) < 500 && !isCalendarGuardStale(45000, now)) return;
    lastResumeAt = now;
    clearStaleWakeTimer();
    startCalendarGuard(true);
    checkMidnightRollover();
    if (isTimerRunning()) {
      warmRunningChimeAudio();
      ensureTimerInterval(true);
    }
    tickTimer();
    runCalendarGuardNow({ isResume: true });
    void storage.flushPending();
    if (isTimerRunning()) void acquireWakeLock(isTimerRunning);
    else flushPendingRemoteSync();
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearStaleWakeTimer();
      stopCalendarGuard();
      releaseWakeLock();
      flushPendingDayHeadline(true);
      if (isTimerRunning()) writeLiveTimer();
      storage.flushPending();
    } else {
      handleAppResume();
    }
  }, listenOpts());

  window.addEventListener('pageshow', handleAppResume, listenOpts());
  window.addEventListener('focus', handleAppResume, listenOpts());
  window.addEventListener('online', handleAppResume, listenOpts());
  document.addEventListener('resume', handleAppResume, listenOpts());

  const maybeWakeStaleGuard = (): void => {
    if (document.hidden) return;
    warmRunningChimeAudio();
    if (!isDaylineDragActive() && isCalendarGuardStale(45000)) handleAppResume();
  };
  const scheduleStaleGuardWake = (): void => {
    if (document.hidden || isDaylineDragActive() || !isCalendarGuardStale(45000) || staleWakeTimerId !== null) return;
    staleWakeTimerId = setTimeout(() => {
      staleWakeTimerId = null;
      maybeWakeStaleGuard();
    }, 0);
  };
  const onPointerUpWake = (): void => {
    warmRunningChimeAudio();
    scheduleStaleGuardWake();
  };
  document.addEventListener('click', maybeWakeStaleGuard, listenOpts({ passive: true }));
  document.addEventListener('keydown', maybeWakeStaleGuard, listenOpts({ passive: true }));
  document.addEventListener('pointerup', onPointerUpWake, listenOpts({ passive: true }));
  document.addEventListener('pointercancel', scheduleStaleGuardWake, listenOpts({ passive: true }));
  document.addEventListener('scroll', scheduleStaleGuardWake, listenOpts({ capture: true, passive: true }));

  window.addEventListener('pagehide', () => {
    clearStaleWakeTimer();
    stopCalendarGuard();
    releaseWakeLock();
    flushPendingDayHeadline(true);
    if (isTimerRunning()) writeLiveTimer();
    storage.flushPending();
  }, listenOpts());
}

export function wireModalEventsOnce(id: ModalId): void {
  teardownModalEvents(id);
  const ctrl = new AbortController();
  modalEventAborts.set(id, ctrl);
  withEventSignal(ctrl.signal, () => {
    switch (id) {
      case 'goal-manager-modal':
        wireGoalManagerEvents();
        return;
      case 'notes-drawer':
        wireNotesDrawerEvents();
        return;
      case 'manual-log-modal':
        wireManualLogEvents();
        return;
      case 'data-modal':
        wireDataModalEvents();
        return;
      case 'recovery-modal':
        wireRecoveryModalEvents();
        return;
      case 'settings-modal':
        wireSettingsModalEvents();
        return;
      default:
        assertNever(id, 'ModalId');
    }
  });
}

export function wireCoreEvents(signal?: AbortSignal): void {
  withEventSignal(signal, () => {
    wireHeaderAndModalEvents();
    wireSyncAndNotesEvents();
    wireGoalStripEvents();
    wireStageAndTimerEvents();
    wireGuardrailsAndLogEvents();
    wireFooterModalTriggers();
    wireGlobalLifecycleEvents();
  });
}
