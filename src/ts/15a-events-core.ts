/* =========================================================================
 * 8A. CORE WORKSPACE, TIMER, NOTES, GOALS, SETTINGS & LIFECYCLE EVENTS
 * ========================================================================= */
import { DAY_MODES, DESIGN_CRAFT_KEYS, GOAL_ACCENT_TOKENS, MAX_GOALS, SCRATCH_KEY, TIMER_MIN_LOG_SEC, TIMER_MIN_RATIO, WEEKDAY_KEYS, getVoiceCopy } from './01-constants';
import { brandId, clampInt, isOneOf, isValidIsoDate, isValidRating } from './02a-utils-pure';
import {
  byId,
  byInput,
  byTextArea,
  closestEl,
  closestFromEvent,
  dataDateKey,
  dataId,
  eventEl,
  getVisibleFocusables,
  onChange,
  onClick,
  onInput,
  onSelectChange,
  onTextAreaInput
} from './02b-dom';
import { getFrictionRules, getRestActivities } from './03-schema';
import { activeDateKey, findDomainById, findGoalById, state } from './03a-store';
import { findDomainContext, getActiveDomain, getActiveDomains } from './03c-selectors';
import { noteRepo, storage } from './05c-storage-engine';
import {
  checkMidnightRollover, clearSessionDeleteArm, dataUi, focusUi, getActiveDateKey, gm,
  isCalendarGuardStale, mlUi, notesUi, planUi, resetGmSubpanels, runCalendarGuardNow,
  settingsUi, shellUi, showToast, startCalendarGuard, stopCalendarGuard, syncAppNav
} from './06-runtime';
import { acquireWakeLock, ensureAudioCtx, releaseWakeLock } from './06b-platform-cues';
import {
  ensureTimerInterval, evaluateFocusFinish, finishCurrentPhase, flushActiveFocusContext,
  getRestRatingDayKey, handleFocusDoneClick, isRecoveryMode, isTimerIdle, isTimerOvertime,
  isTimerRunning, launchRecoverySprint, pauseTimer, resetTimer, returnToFocusView,
  selectRestActivity, setDurations, setRestActivityDone, setTimerEndBehavior,
  shuffleRestActivity, stepDefaultFocus, stepFocus, stepRest, takeStandaloneRest,
  tickTimer, timer, toggleTimer, writeLiveTimer
} from './07-timer';
import { isDaylineDragActive, renderTodayDayline } from './08a-dayline';
import { renderDurations, renderGuardrails, renderRestView, renderSessionLog } from './08b-render-focus';
import { renderGoalManager } from './09a-render-goal-manager';
import { renderDataModal, renderManualLogModal, syncManualLogControls } from './09b-render-modals';
import { getNotesDiaryDateKey, renderNotesDrawer, renderNotesSearch, renderNotesStatus, resetNotesSearch } from './10-render-notes';
import { renderPlanView } from './11d-render-plan-sheet';
import { invalidateViews, setWorkspaceView } from './12-render-shell';
import {
  MODAL_IDS, adjustFloor, closeModal, ensureWritable, exportAllNotesMd, exportCurrentNoteMd,
  flushPendingRemoteSync, getOpenModal, handleSessionDeleteClick, hasPendingRemoteSync,
  insertScratchStamp, maybeApplyRemoteSync, moveScratchToActiveDomain, openManualLogModal,
  openNotesDrawer, openRecoveryModal, resetTodayFloorPin, saveActiveNoteDraft,
  saveDayHeadlineText, saveManualLog, selectDomain, setAutoRest, setDiaryDate, setFocusMode,
  setIntentText, setNotesTab, setPosture, setSessionRating, shiftDiaryDate, toggleChime,
  toggleFrictionRule, toggleGrayscale, toggleNapFree, toggleNotesSearch, toggleTheme
} from './13a-actions-focus';
import {
  addCueItemFromSettings, addRestRitualFromSettings, applyBackupJsonText, applyDayRhythmPreset,
  applyFrictionPreset, cancelSettingsRowEdit, cloneCurrentRhythmIntoSeasonForm, closeRhythmSeasonForm,
  copyBackupJson, cycleDefaultWeekdayMode, cycleSeasonDraftWeekday, deleteFrictionRule,
  deleteRestActivity, deleteRhythmSeason, deleteSettingsRowAndFocus, exportBackup, exportCsv,
  focusMovedRowControl, importBackup, mutateFrictionRules, mutateRestActivities, openDataModal,
  openRhythmSeasonForm, openSettingsModal, resetDefaultWeekRhythm, resetRestActivitiesToDefault,
  saveCueEdit, saveRestRitualEdit, saveRhythmSeason, setAppVoice, setDayRhythm, setDesignCraft,
  setFloorModeCalc, setFloorUnit, setRailModule, setRailState, setRestRatingPrompt,
  setSeasonDraftCustomWeek, setSeasonDraftModeCalc, setSeasonDraftUnit, setSettingsTab,
  setTextScale, startSettingsRowEdit, stepDefaultFloorMode, stepSeasonDraftMode, stepTextScale,
  swapListItem, toggleDataPasteDrawer, toggleRailExpanded, toggleSettingsAccordion, triggerBackupImportFile
} from './13b-actions-manage';
import {
  activateGoal, addDomainToSelectedGoal, archiveDomain, archiveSelectedGoal, closeGoalPhaseEditor,
  closeTrackCycle, closeTrackCycleEditor, completeSelectedGoal, createGoalFromModal, deleteGoalPhase,
  deleteSelectedGoal, deleteTrackCycle, focusDomainRenameBtn, openCloseTrackCyclePanel,
  openGoalLastDomainNote, openGoalManager, openGoalPhaseEditor, openTrackCycleEditor, pauseSelectedGoal,
  restoreDomain, restoreSelectedGoal, saveDomainRename, saveGoalPhase, saveSelectedGoalDetails,
  saveTrackCycle, setGoalManagerView, setSelectedGoalAccent, setSelectedGoalKind, setSelectedGoalPlanned,
  toggleCompanionTrack, toggleDomainPosture, toggleGoalCompletePanel, toggleGoalPausePanel
} from './13c-actions-goals';
import { closeDaylineComposer } from './13d-actions-dayline';
import { closeCalendarEventEditor, closePlanSketchEditor, openPlanForDate, togglePlanRhythmPicker, togglePlanTools } from './13e-actions-plan';
import type {
  CycleId,
  DomainId,
  GoalId,
  IsoDateKey,
  PhaseId,
  RestActivityId,
  RuleId,
  SeasonId
} from './types/index';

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

function wireSyncAndNotesEvents(): void {
  // Cross-tab BroadcastChannel sync + concurrent-timer protection + Notes Drawer events
  storage.setReadOnlyListener(() => {
    showToast('Storage is read-only — changes cannot be saved in an older app version.');
  });
  noteRepo.setChangeListener(() => {
    if (!byId('notes-drawer').hidden) renderNotesDrawer(true);
    if (!byId('data-modal').hidden) renderDataModal();
    invalidateViews(['plan']);
  });
  storage.setDaysHydratedListener((addedCount) => {
    if (!byId('goal-manager-modal').hidden) renderGoalManager(false);
    if (!byId('data-modal').hidden) renderDataModal();
    if (addedCount > 0) {
      if (shellUi.activeView === 'focus') renderTodayDayline();
      invalidateViews(['plan', 'insights']);
    }
  });
  storage.setRemoteSyncListener((msg) => {
    void maybeApplyRemoteSync(msg || null);
  });
  storage.setTimerActiveProvider(() => isTimerRunning());
  storage.setRemoteTimerListener((msg) => {
    if (!isTimerRunning()) return;
    const phaseLabel = msg?.phase === 'rest' ? 'Rest' : 'Focus';
    pauseTimer({ keepLiveTimer: true, statusMsg: `Paused here — ${phaseLabel} timer started in another tab.` });
    showToast(`Timer paused here (${phaseLabel} running in another tab).`);
  });
  let remoteSyncBlurTimerId: ReturnType<typeof setTimeout> | null = null;
  document.addEventListener('focusout', () => {
    if (!hasPendingRemoteSync() || remoteSyncBlurTimerId !== null) return;
    remoteSyncBlurTimerId = setTimeout(() => {
      remoteSyncBlurTimerId = null;
      flushPendingRemoteSync();
    }, 0);
  });
  noteRepo.setCommitListener(() => { renderNotesStatus(); });
  onClick('btn-open-notes', () => {
    if (byId('notes-drawer').hidden) openNotesDrawer();
    else closeModal('notes-drawer');
  });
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
    void noteRepo.flush();
    const pickedId = sel.value ? brandId<DomainId>(sel.value) : null;
    notesUi.pinnedDomainId = (!pickedId || pickedId === getActiveDomain().id) ? null : pickedId;
    renderNotesDrawer(true);
    syncAppNav('replace');
  });
  onClick('btn-notes-jump-active', () => {
    void noteRepo.flush();
    notesUi.pinnedDomainId = null;
    renderNotesDrawer(true);
    byId('notes-textarea').focus();
    syncAppNav('replace');
  });
  onTextAreaInput('notes-textarea', (ta) => saveActiveNoteDraft(ta.value));
  onClick('btn-notes-search', () => toggleNotesSearch());
  onInput('notes-search-input', (inp) => {
    notesUi.searchQuery = inp.value;
    renderNotesSearch(false);
  });
  byId('notes-search-results').addEventListener('click', (ev) => {
    const hit = closestFromEvent(ev, '[data-note-hit-key]');
    if (!hit) return;
    void noteRepo.flush();
    const key = hit.dataset.noteHitKey;
    if (!key) return;
    if (key === SCRATCH_KEY) {
      notesUi.tab = 'scratch';
    } else if (key.startsWith('diary:')) {
      const dk = hit.dataset.noteHitDate || key.slice(6);
      if (!isValidIsoDate(dk)) return;
      notesUi.tab = 'diary';
      notesUi.diaryDateKey = dk === getActiveDateKey() ? null : dk;
    } else if (key.startsWith('goal:')) {
      showToast('Goal strategy notes open in a future update — included in backups & exports.');
      return;
    } else {
      const dId = dataId<DomainId>(hit, 'noteHitDomain');
      if (!dId || !findDomainContext(dId)) {
        showToast('That domain was removed — note is kept for export only.');
        return;
      }
      notesUi.tab = 'domain';
      notesUi.pinnedDomainId = dId === getActiveDomain().id ? null : dId;
    }
    resetNotesSearch();
    renderNotesDrawer(true);
    byId('notes-textarea').focus();
    syncAppNav('pop-if-match');
  });
  onClick('btn-notes-stamp', insertScratchStamp);
  onClick('btn-notes-move', moveScratchToActiveDomain);
  onClick('btn-notes-export-md', exportCurrentNoteMd);
  onClick('btn-notes-export-all-md', exportAllNotesMd);

}

function wireGoalManagerEvents(): void {
  // Goal / Track Strip & Manager trigger
  onClick('goal-cards-grid', (ev) => {
    const card = closestFromEvent(ev, '[data-goal-id]');
    const nextId = dataId<GoalId>(card, 'goalId');
    if (!nextId || nextId === state.workspace.activeGoalContextId) return;
    activateGoal(nextId, true);
  });
  onClick('btn-manage-goals', () => openGoalManager(false));
  onClick('btn-stage-edit-domains', () => openGoalManager(true));
  onClick('btn-close-goals', () => closeModal('goal-manager-modal'));
  onClick('btn-gm-view-manage', () => setGoalManagerView('manage'));
  onClick('btn-gm-view-archive', () => setGoalManagerView('archive'));
  onClick('gm-archive-gallery', (ev) => {
    const btn = closestFromEvent(ev, '[data-gm-open-plate-goal]');
    if (!btn) return;
    const wasArchive = gm.viewMode === 'archive';
    gm.viewMode = 'manage';
    const plateGoalId = dataId<GoalId>(btn, 'gmOpenPlateGoal');
    if (!plateGoalId) return;
    gm.selectedGoalId = plateGoalId;
    resetGmSubpanels();
    renderGoalManager(true);
    if (wasArchive) syncAppNav('pop-if-match');
  });
  onClick('gm-accent-picker', (ev) => {
    const btn = closestFromEvent(ev, '[data-gm-accent]');
    const accent = btn?.dataset.gmAccent;
    if (isOneOf(GOAL_ACCENT_TOKENS, accent)) setSelectedGoalAccent(accent);
  });
  onClick('btn-gm-companion', () => { if (gm.selectedGoalId) toggleCompanionTrack(gm.selectedGoalId); });
  onClick('btn-gm-open-last-note', () => { if (gm.selectedGoalId) openGoalLastDomainNote(gm.selectedGoalId); });

  onClick('gm-goal-list', (ev) => {
    const tab = closestFromEvent(ev, '[data-gm-goal-id]');
    if (!tab) return;
    gm.creating = false;
    const tabGoalId = dataId<GoalId>(tab, 'gmGoalId');
    if (!tabGoalId) return;
    gm.selectedGoalId = tabGoalId;
    gm.renamingDomainId = null;
    gm.confirmDeleteId = null;
    resetGmSubpanels();
    renderGoalManager(true);
  });

  onClick('btn-gm-new', () => {
    if (state.goals.length >= MAX_GOALS) { showToast(`Limit of ${MAX_GOALS} Goals/Tracks reached.`); return; }
    gm.creating = true;
    gm.newKind = 'goal';
    gm.confirmDeleteId = null;
    gm.renamingDomainId = null;
    resetGmSubpanels();
    byInput('gm-new-name').value = '';
    byInput('gm-new-date').value = '';
    byInput('gm-new-domain').value = '';
    byInput('gm-new-tentative').value = '';
    renderGoalManager();
    byId('gm-new-name').focus();
  });

  onClick('gm-new-kind-goal', () => { gm.newKind = 'goal'; renderGoalManager(); });
  onClick('gm-new-kind-track', () => { gm.newKind = 'track'; renderGoalManager(); });
  onClick('btn-gm-create-cancel', () => { gm.creating = false; renderGoalManager(); });
  onClick('btn-gm-create-save', createGoalFromModal);
  byId('gm-create-panel').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && eventEl(ev)?.tagName === 'INPUT') {
      ev.preventDefault();
      createGoalFromModal();
    }
  });

  onClick('gm-edit-kind-goal', () => setSelectedGoalKind('goal'));
  onClick('gm-edit-kind-track', () => setSelectedGoalKind('track'));
  onClick('btn-gm-save', saveSelectedGoalDetails);
  ['gm-edit-name', 'gm-edit-tentative'].forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveSelectedGoalDetails(); }
    });
  });
  byId('gm-edit-start-date').addEventListener('change', () => {
    const st = byInput('gm-edit-start-date').value;
    const en = byInput('gm-edit-date');
    if (st && en.value && en.value < st) en.value = st;
  });
  onClick('btn-gm-activate', () => {
    if (!ensureWritable()) return;
    const g = (gm.selectedGoalId ? findGoalById(gm.selectedGoalId) : null);
    if (!g || !activateGoal(g.id, false)) return;
    renderGoalManager(false);
    showToast(`"${g.name}" is now your Active Focus.`);
  });
  onClick('btn-gm-pause', toggleGoalPausePanel);
  onClick('btn-gm-pause-cancel', () => { gm.pauseOpen = false; renderGoalManager(false); });
  onClick('btn-gm-pause-confirm', () => pauseSelectedGoal());
  byId('gm-pause-note').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); pauseSelectedGoal(); }
  });
  onClick('btn-gm-plan', setSelectedGoalPlanned);
  onClick('btn-gm-complete', toggleGoalCompletePanel);
  onClick('btn-gm-complete-cancel', () => { gm.completeOpen = false; renderGoalManager(false); });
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
  ['gm-phase-name', 'gm-phase-note'].forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveGoalPhase(); }
    });
  });
  byId('gm-phase-start').addEventListener('change', () => {
    const st = byInput('gm-phase-start').value;
    const en = byInput('gm-phase-end');
    if (st && en.value && en.value < st) en.value = st;
  });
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
  ['gm-cycle-name', 'gm-cycle-target-days', 'gm-cycle-target-blocks'].forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveTrackCycle(); }
    });
  });
  byId('gm-cycle-start').addEventListener('change', () => {
    const st = byInput('gm-cycle-start').value;
    const en = byInput('gm-cycle-end');
    if (st && en.value && en.value < st) en.value = st;
  });
  onClick('btn-gm-cycle-close-cancel', () => { gm.closingCycleId = null; renderGoalManager(false); });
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
    gm.addDomainPosture = gm.addDomainPosture === 'seated' ? 'standing' : 'seated';
    byId('btn-gm-add-posture').textContent = gm.addDomainPosture === 'standing' ? 'Standing' : 'Seated';
  });
  onClick('btn-gm-add-domain', addDomainToSelectedGoal);
  byId('gm-add-domain-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); addDomainToSelectedGoal(); }
  });

  onClick('gm-domain-list', (ev) => {
    const target = eventEl(ev);
    const g = (gm.selectedGoalId ? findGoalById(gm.selectedGoalId) : null);
    if (!target || !g) return;
    const postDomId = dataId<DomainId>(closestEl(target, '[data-gm-toggle-posture]'), 'gmTogglePosture');
    if (postDomId) { toggleDomainPosture(g.id, postDomId); return; }
    const startRenId = dataId<DomainId>(closestEl(target, '[data-gm-start-rename]'), 'gmStartRename');
    if (startRenId) {
      gm.renamingDomainId = startRenId;
      renderGoalManager(false);
      byId('gm-domain-list').querySelector<HTMLElement>(`[data-gm-rename-input="${gm.renamingDomainId}"]`)?.focus();
      return;
    }
    const saveRenId = dataId<DomainId>(closestEl(target, '[data-gm-save-rename]'), 'gmSaveRename');
    if (saveRenId) { saveDomainRename(saveRenId); return; }
    const cancelRenId = dataId<DomainId>(closestEl(target, '[data-gm-cancel-rename]'), 'gmCancelRename');
    if (cancelRenId) {
      gm.renamingDomainId = null;
      renderGoalManager(false);
      focusDomainRenameBtn(cancelRenId);
      return;
    }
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
      gm.renamingDomainId = null;
      renderGoalManager(false);
      focusDomainRenameBtn(domId);
    }
  });

  onClick('gm-archived-domains', (ev) => {
    const resBtn = closestFromEvent(ev, '[data-gm-restore-domain]');
    const restoreDomId = dataId<DomainId>(resBtn, 'gmRestoreDomain');
    if (restoreDomId && gm.selectedGoalId) restoreDomain(gm.selectedGoalId, restoreDomId);
  });
}

function bindDurationInput(id: string, isFocus: boolean): void {
  const inp = byInput(id);
  const apply = (val: number): boolean => isFocus
    ? setDurations(val, state.config.restMin)
    : setDurations(state.config.focusMin, val, { preserveStaged: true });
  inp.addEventListener('change', () => {
    const raw = inp.value.trim();
    apply(raw === '' ? NaN : Number(raw));
  });
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') inp.blur(); });
}

function wireStageAndTimerEvents(): void {
  // Stage bar & lifecycle phase controls
  onClick('btn-back-to-focus', returnToFocusView);
  onClick('btn-take-rest', takeStandaloneRest);
  onClick('btn-toggle-intervals', () => {
    focusUi.intervalsOpen = !focusUi.intervalsOpen;
    renderDurations();
  });
  onClick('btn-focus-mode', () => setFocusMode(!shellUi.focusMode));
  for (const id of ['focus-hero-canvas', 'rest-clock-bar']) {
    const node = byId(id);
    node.addEventListener('animationend', (ev) => {
      if (ev.target === node && ev.animationName === 'stage-morph-hero') {
        node.classList.remove('is-morphing');
      }
    });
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
    if (btn) setDurations(Number(btn.dataset.presetFocus), Number(btn.dataset.presetRest));
  });
  onClick('btn-end-overtime', () => setTimerEndBehavior('overtime'));
  onClick('btn-end-auto', () => setTimerEndBehavior('auto'));
  onChange('chk-auto-rest', (cb) => setAutoRest(cb.checked));

  // Rest rituals & optional 1-5 rating
  onClick('rest-rating-pills', (ev) => {
    const btn = closestFromEvent(ev, '[data-rest-rating]');
    if (btn) setSessionRating(0, Number(btn.dataset.restRating), getRestRatingDayKey());
  });
  onClick('btn-toggle-rest-list', () => {
    focusUi.restListOpen = !focusUi.restListOpen;
    renderRestView();
  });
  onClick('btn-shuffle-rest', shuffleRestActivity);
  onClick('btn-stage-edit-rituals', () => openSettingsModal('prefs', '#settings-ritual-add-title'));
  onChange('chk-rest-done', (cb) => setRestActivityDone(cb.checked));
  onClick('rest-options-list', (ev) => {
    const opt = closestFromEvent(ev, '[data-rest-idx]');
    if (!opt) return;
    const maxIdx = Math.max(0, getRestActivities(state).length - 1);
    focusUi.restListOpen = false;
    selectRestActivity(clampInt(opt.dataset.restIdx, 0, maxIdx, 0));
  });

  // Focus Domain, Block Intent & Posture
  onClick('domain-chips', (ev) => {
    const chip = closestFromEvent(ev, '[data-domain-id]');
    const chipDomId = dataId<DomainId>(chip, 'domainId');
    if (chipDomId) selectDomain(chipDomId);
  });

  const intentInp = byInput('input-intent');
  intentInp.addEventListener('input', () => setIntentText(intentInp.value, false));
  intentInp.addEventListener('blur', () => flushActiveFocusContext());
  intentInp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') intentInp.blur(); });
  const recIntentInp = byId('input-recovery-intent');
  recIntentInp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') recIntentInp.blur(); });

  onClick('btn-posture-pill', () => setPosture(state.local.posture === 'seated' ? 'standing' : 'seated'));
}

let focusHeadlineDirty = false;
function syncFocusHeadlineCommitted(): void {
  if (!focusHeadlineDirty) return;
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
    const idx = Number(pickBtn.dataset.sessionIdx);
    const val = Number(pickBtn.dataset.pickSessionRating);
    if (Number.isInteger(idx) && idx >= 0) setSessionRating(idx, val);
    return true;
  }
  const delBtn = closestEl(target, '[data-del-session-idx]');
  if (delBtn) {
    const idx = Number(delBtn.dataset.delSessionIdx);
    if (Number.isInteger(idx) && idx >= 0) handleSessionDeleteClick(idx, delBtn.dataset.delSessionKey || '');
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
    const cb = closestFromEvent<HTMLInputElement>(ev, '[data-friction-id]');
    const ruleId = dataId<RuleId>(cb, 'frictionId');
    if (cb && ruleId) toggleFrictionRule(ruleId, cb.checked);
  });

  onClick('btn-friction-toggle', () => {
    focusUi.frictionExpanded = !focusUi.frictionExpanded;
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
  onClick('btn-close-manual-log', () => closeModal('manual-log-modal'));
  onClick('btn-ml-cancel', () => closeModal('manual-log-modal'));
  onSelectChange('ml-goal-select', (sel) => {
    const g = sel.value ? findGoalById(brandId<GoalId>(sel.value)) : null;
    if (!g) return;
    mlUi.goalId = g.id;
    const firstDom = getActiveDomains(g)[0];
    if (firstDom) {
      mlUi.domainId = firstDom.id;
      mlUi.posture = firstDom.defaultPosture;
    }
    renderManualLogModal();
  });
  onClick('ml-domain-chips', (ev) => {
    const chip = closestFromEvent(ev, '[data-ml-domain-id]');
    const domId = dataId<DomainId>(chip, 'mlDomainId');
    if (!domId || !mlUi.goalId) return;
    const dom = findDomainById(mlUi.goalId, domId);
    if (!dom) return;
    mlUi.domainId = dom.id;
    mlUi.posture = dom.defaultPosture;
    renderManualLogModal();
  });
  onClick('ml-dur-presets', (ev) => {
    const btn = closestFromEvent(ev, '[data-ml-preset-min]');
    if (!btn) return;
    mlUi.minutes = clampInt(btn.dataset.mlPresetMin, 1, 180, 25);
    byInput('ml-minutes').value = String(mlUi.minutes);
    syncManualLogControls();
  });
  onInput('ml-minutes', (inp) => {
    const n = Number(inp.value);
    if (Number.isInteger(n) && n >= 1 && n <= 180) {
      mlUi.minutes = n;
      syncManualLogControls();
    }
  });
  onClick('ml-posture-seated', () => { mlUi.posture = 'seated'; syncManualLogControls(); });
  onClick('ml-posture-standing', () => { mlUi.posture = 'standing'; syncManualLogControls(); });
  onClick('ml-rating-pills', (ev) => {
    const btn = closestFromEvent(ev, '[data-ml-rating]');
    if (!btn) return;
    const n = clampInt(btn.dataset.mlRating, 1, 5, 0);
    if (isValidRating(n)) {
      mlUi.rating = mlUi.rating === n ? null : n;
      syncManualLogControls();
    }
  });
  onClick('btn-ml-save', saveManualLog);
  byId('ml-minutes').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  });
  byId('ml-intent').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  });
  byId('ml-time').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  });

  onClick('session-log-list', (ev) => {
    const target = eventEl(ev);
    if (!target) return;
    const rateBtn = closestEl(target, '[data-rate-session-key]');
    if (rateBtn?.dataset.rateSessionKey) {
      const k = rateBtn.dataset.rateSessionKey;
      clearSessionDeleteArm();
      focusUi.ratingSessionKey = focusUi.ratingSessionKey === k ? null : k;
      renderSessionLog();
      return;
    }
    handleSessionRatingOrDeleteClick(target);
  });

  const dayHeadInp = byInput('input-day-headline');
  let headlineDateKey: IsoDateKey | null = null;
  focusHeadlineDirty = false;
  storage.onStateCommit('focus-headline', syncFocusHeadlineCommitted);
  const saveDayHeadline = (immediate: boolean): void => {
    if (storage.getMode() === 'readonly') return;
    const key = headlineDateKey || getActiveDateKey();
    const val = dayHeadInp.value.trim().slice(0, 300);
    const prev = state.days[key]?.headline || '';
    if (prev === val && !(immediate && focusHeadlineDirty)) return;
    focusHeadlineDirty = !immediate;
    byId('day-headline-status').textContent = val ? (immediate ? 'Saved' : 'Saving…') : '';
    if (!saveDayHeadlineText(key, val, immediate)) {
      focusHeadlineDirty = false;
      byId('day-headline-status').textContent = prev ? 'Saved' : '';
    }
  };
  dayHeadInp.addEventListener('focus', () => { headlineDateKey = getActiveDateKey(); });
  dayHeadInp.addEventListener('input', () => saveDayHeadline(false));
  dayHeadInp.addEventListener('blur', () => {
    const prevKey = headlineDateKey;
    saveDayHeadline(true);
    headlineDateKey = null;
    focusHeadlineDirty = false;
    if (prevKey && prevKey !== activeDateKey) {
      const todayHeadline = state.days[activeDateKey]?.headline || '';
      dayHeadInp.value = todayHeadline;
      byId('day-headline-status').textContent = todayHeadline ? 'Saved' : '';
    }
  });
  dayHeadInp.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveDayHeadline(true); dayHeadInp.blur(); }
  });

}

function wireSettingsAndBackupEvents(): void {
  // Settings & Guide modal
  onClick('btn-open-settings', () => openSettingsModal('prefs'));
  onClick('btn-open-guide', () => openSettingsModal('guide'));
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
    const btn = closestFromEvent<HTMLButtonElement>(ev, '[data-floor-mode-step]');
    const modeKey = btn?.dataset.floorModeStep;
    if (btn && !btn.disabled && isOneOf(DAY_MODES, modeKey)) stepDefaultFloorMode(modeKey, Number(btn.dataset.floorStepDelta));
  });
  onClick('settings-week-rhythm-grid', (ev) => {
    const btn = closestFromEvent<HTMLButtonElement>(ev, '[data-floor-week-day]');
    const dowKey = btn?.dataset.floorWeekDay;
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
    const btn = closestFromEvent<HTMLButtonElement>(ev, '[data-floor-mode-step]');
    const modeKey = btn?.dataset.floorModeStep;
    if (btn && !btn.disabled && isOneOf(DAY_MODES, modeKey)) stepSeasonDraftMode(modeKey, Number(btn.dataset.floorStepDelta));
  });
  onChange('chk-season-custom-week', (cb) => setSeasonDraftCustomWeek(cb.checked));
  onClick('season-week-grid', (ev) => {
    const btn = closestFromEvent<HTMLButtonElement>(ev, '[data-floor-week-day]');
    const dowKey = btn?.dataset.floorWeekDay;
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
  });
  ['season-name-input', 'season-note-input'].forEach((id) => {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveRhythmSeason(); }
    });
  });

  onClick('settings-day-presets', (ev) => {
    const btn = closestFromEvent<HTMLButtonElement>(ev, '[data-day-rhythm-preset]');
    if (btn && !btn.disabled && btn.dataset.dayRhythmPreset) applyDayRhythmPreset(btn.dataset.dayRhythmPreset);
  });
  onSelectChange('settings-day-start', (sel) => { setDayRhythm({ dayStartMin: Number(sel.value) }); });
  onSelectChange('settings-day-end', (sel) => { setDayRhythm({ dayEndMin: Number(sel.value) }); });
  onSelectChange('settings-day-cutoff', (sel) => { setDayRhythm({ dayCutoffMin: Number(sel.value) }); });
  onClick('btn-text-scale-dec', () => stepTextScale(-1));
  onClick('btn-text-scale-reset', () => setTextScale(100));
  onClick('btn-text-scale-inc', () => stepTextScale(1));
  byId('settings-craft-list').addEventListener('change', (ev) => {
    const inp = closestFromEvent<HTMLInputElement>(ev, '[data-craft-key]');
    const craftKey = inp?.dataset.craftKey;
    if (inp && isOneOf(DESIGN_CRAFT_KEYS, craftKey)) setDesignCraft(craftKey, inp.checked);
  });
  onClick('btn-toggle-settings-rituals', () => toggleSettingsAccordion('rituals'));
  onClick('btn-toggle-settings-cues', () => toggleSettingsAccordion('cues'));
  onClick('btn-rituals-reset-default', resetRestActivitiesToDefault);
  onClick('btn-rituals-add', addRestRitualFromSettings);
  for (const id of ['settings-ritual-add-title', 'settings-ritual-add-desc']) {
    byId(id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        addRestRitualFromSettings();
      }
    });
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
      const dir = Number(moveBtn.dataset.ritualDir);
      if (mutateRestActivities((list) => swapListItem(list, moveRitId, dir))) {
        focusMovedRowControl('settings-rituals-list', 'data-ritual-move', 'data-ritual-dir', 'data-ritual-edit', moveRitId, dir);
      }
      return;
    }
    const delRitId = dataId<RestActivityId>(closestEl(target, '[data-ritual-del]'), 'ritualDel');
    if (delRitId) deleteSettingsRowAndFocus(delRitId, () => getRestActivities(state), deleteRestActivity, 'settings-rituals-list', 'data-ritual-edit', 'settings-ritual-add-title');
  });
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
  });

  onClick('btn-cues-preset-calm', () => applyFrictionPreset('calm'));
  onClick('btn-cues-preset-direct', () => applyFrictionPreset('direct'));
  onClick('btn-cues-reset-default', () => applyFrictionPreset('default'));
  onClick('btn-cues-add', addCueItemFromSettings);
  byId('settings-cue-add-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); addCueItemFromSettings(); }
  });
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
      const dir = Number(moveBtn.dataset.cueDir);
      if (mutateFrictionRules((list) => swapListItem(list, moveCueId, dir))) {
        focusMovedRowControl('settings-cues-list', 'data-cue-move', 'data-cue-dir', 'data-cue-edit', moveCueId, dir);
      }
      return;
    }
    const delCueId = dataId<RuleId>(closestEl(target, '[data-cue-del]'), 'cueDel');
    if (delCueId) deleteSettingsRowAndFocus(delCueId, () => getFrictionRules(state), deleteFrictionRule, 'settings-cues-list', 'data-cue-edit', 'settings-cue-add-input');
  });
  byId('settings-cues-list').addEventListener('keydown', (ev) => {
    const inp = closestFromEvent(ev, '[data-cue-input]');
    const cueId = dataId<RuleId>(inp, 'cueInput');
    if (!cueId) return;
    if (ev.key === 'Enter') { ev.preventDefault(); saveCueEdit(cueId); }
    else if (ev.key === 'Escape') {
      ev.stopPropagation();
      cancelSettingsRowEdit('editingRuleId', cueId, 'settings-cues-list', 'data-cue-edit');
    }
  });

  // Recovery modal & Data Vault modal (Local Storage, JSON Backups, Clipboard Restore & CSV)
  onClick('btn-close-recovery', () => closeModal('recovery-modal'));
  onClick('btn-launch-10m', () => launchRecoverySprint(10));
  onClick('btn-launch-15m', () => launchRecoverySprint(15));
  onClick('btn-open-data', () => openDataModal(false));
  onClick('btn-close-data', () => closeModal('data-modal'));
  onClick('btn-export-csv', () => { void exportCsv(); });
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
    const tab = closestFromEvent(ev, '[role="tab"]');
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
        const domId = gm.renamingDomainId;
        gm.renamingDomainId = null;
        renderGoalManager(false);
        focusDomainRenameBtn(domId);
      } else if (openModalEl && openModalEl.id === 'goal-manager-modal' && (gm.creating || gm.pauseOpen || gm.completeOpen || gm.phaseFormOpen || gm.cycleFormOpen || gm.closingCycleId)) {
        gm.creating = false;
        resetGmSubpanels();
        renderGoalManager(false);
      } else if (openModalEl && openModalEl.id === 'goal-manager-modal' && gm.confirmDeleteId) {
        gm.confirmDeleteId = null;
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
      else if (shellUi.activeView === 'plan' && planUi.stampMode) { planUi.stampMode = null; renderPlanView(); }
      else if (shellUi.activeView === 'plan' && planUi.toolsOpen) { togglePlanTools(false); }
      else if (shellUi.activeView === 'plan' && focusUi.confirmDeleteSessionKey) {
        clearSessionDeleteArm();
        renderPlanView();
      }
      else if (shellUi.activeView === 'plan' && planUi.selectedBlockId) { planUi.selectedBlockId = null; renderPlanView(); }
      else if (shellUi.activeView === 'plan' || shellUi.activeView === 'insights') setWorkspaceView('focus');
      else if (focusUi.intervalsOpen) { focusUi.intervalsOpen = false; renderDurations(); }
      else if (focusUi.restListOpen) { focusUi.restListOpen = false; renderRestView(); }
      else if (focusUi.daylineComposerOpen) { closeDaylineComposer(); }
      else if (focusUi.confirmDeleteSessionKey || focusUi.ratingSessionKey) {
        clearSessionDeleteArm();
        focusUi.ratingSessionKey = null;
        renderSessionLog();
      }
      else if (focusUi.daylineSelectedId) { focusUi.daylineSelectedId = null; renderTodayDayline(); }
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
      if (timer.phase === 'focus') {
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
  });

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
      if (isTimerRunning()) writeLiveTimer();
      storage.flushPending();
    } else {
      handleAppResume();
    }
  });

  window.addEventListener('pageshow', handleAppResume);
  window.addEventListener('focus', handleAppResume);
  window.addEventListener('online', handleAppResume);
  document.addEventListener('resume', handleAppResume);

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
  document.addEventListener('click', maybeWakeStaleGuard, { passive: true });
  document.addEventListener('keydown', maybeWakeStaleGuard, { passive: true });
  document.addEventListener('pointerup', onPointerUpWake, { passive: true });
  document.addEventListener('pointercancel', scheduleStaleGuardWake, { passive: true });
  document.addEventListener('scroll', scheduleStaleGuardWake, { capture: true, passive: true });

  window.addEventListener('pagehide', () => {
    clearStaleWakeTimer();
    stopCalendarGuard();
    releaseWakeLock();
    if (isTimerRunning()) writeLiveTimer();
    storage.flushPending();
  });
}

export function wireCoreEvents(): void {
  wireHeaderAndModalEvents();
  wireSyncAndNotesEvents();
  wireGoalManagerEvents();
  wireStageAndTimerEvents();
  wireGuardrailsAndLogEvents();
  wireSettingsAndBackupEvents();
  wireGlobalLifecycleEvents();
}
