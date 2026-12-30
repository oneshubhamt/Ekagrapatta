/* =========================================================================
 * 8C. CENTRALIZED APP COMPOSITION ROOT (NON-NULLABLE IOC HOOK WIRING)
 * ========================================================================= */
import { assertNever } from './02a-utils-pure';
import { byId } from './02b-dom';
import { registerStoreHooks } from './03a-store';
import { noteRepo, storage } from './05c-storage-engine';
import {
  emitBlockLifecycle,
  focusUi,
  insightsUi,
  onBlockEvent,
  planUi,
  registerRuntimeHooks,
  shellUi,
  showToast
} from './06-runtime';
import {
  clearStagedPlannedBlock,
  isTimerRunning,
  pauseTimer,
  registerTimerHooks
} from './07-timer';
import {
  registerFocusListPulseHandler,
  registerPlanPulseHandler,
  renderDaylinePulse,
  renderTodayDayline
} from './08a-dayline';
import {
  renderClockTick,
  renderDomainAndIntent,
  renderDurations,
  renderGuardrails,
  renderRestDoneState,
  renderRestView,
  renderSessionLog,
  renderStageChrome,
  renderStatusLine,
  syncFocusDoneButton,
  syncIntentPin
} from './08b-render-focus';
import { renderGoalManager } from './09a-render-goal-manager';
import { renderDataModal } from './09b-render-modals';
import {
  cancelNotesSearchPending,
  getActiveFocusedDiaryNoteKey,
  renderNotesDrawer,
  renderNotesStatus
} from './10-render-notes';
import { pulsePlanTodayDayline } from './11d-render-plan-sheet';
import {
  invalidateViews,
  renderStorageStatus,
  runViewTransition,
  setWorkspaceView,
  showToastImpl,
  syncFocusIfActive
} from './12-render-shell';
import {
  clearPendingDayHeadline,
  closeModal,
  ensureWritable,
  flushPendingRemoteSync,
  hasPendingRemoteSync,
  maybeApplyRemoteSync,
  reconcileUiSelectionsAfterSync,
  scheduleWriteIdleRemoteFlush
} from './13a-actions-focus';
import {
  isAppNavVtSuppressedImpl,
  syncAppNavImpl
} from './14-platform';
import { resetFocusHeadlineDirty } from './15a-events-core';
import { resetPlanHeadlineDirty } from './15b-events-temporal';

let appHooksWired = false;

export function wireAppHooks(): void {
  if (appHooksWired) return;
  appHooksWired = true;

  registerStoreHooks({
    getRev: (storeName) => storage.getRev(storeName),
    listNoteKeys: () => noteRepo.listKeys(),
    hasNoteKey: (key) => noteRepo.hasKey(key)
  });

  registerRuntimeHooks({
    onMidnightResetTimer: () => { clearStagedPlannedBlock(); },
    onCalendarGuardTick: (isResume) => renderDaylinePulse(false, { wakeNonInput: Boolean(isResume) }),
    onResetNotesSearch: cancelNotesSearchPending,
    onMidnightInvalidate: () => invalidateViews(['all']),
    onInlineEditorClosed: flushPendingRemoteSync,
    showToast: showToastImpl,
    getActiveFocusedDiaryNoteKey,
    syncNav: syncAppNavImpl,
    isNavVtSuppressed: isAppNavVtSuppressedImpl
  });

  registerTimerHooks({
    renderDaylinePulse,
    renderTodayDayline,
    renderTodayDaylineIfStream: () => {
      if (focusUi.daylineMode === 'stream') renderTodayDayline();
    },
    onStageTransition: (usedVt) => {
      focusUi.skipMorphOnce = usedVt;
      try {
        invalidateViews(['focus', 'plan', 'insights']);
      } finally {
        focusUi.skipMorphOnce = false;
      }
    },
    onFloorBlockIgnited: (blockIdx) => {
      focusUi.igniteFloorIdx = blockIdx;
    },
    onTimerStartVeil: (phase, fullRender) => {
      if (focusUi.intervalsOpen) {
        focusUi.intervalsOpen = false;
        if (!fullRender) renderDurations();
      }
      if (phase === 'rest' && focusUi.restListOpen) {
        focusUi.restListOpen = false;
        if (!fullRender) renderRestView();
      }
    },
    renderClockTick,
    renderDomainAndIntent,
    renderDurations,
    renderGuardrails,
    renderRestDoneState,
    renderRestView,
    renderStageChrome,
    renderStatusLine,
    syncFocusDoneButton,
    syncIntentPin,
    invalidateViews,
    syncFocusIfActive,
    runViewTransition,
    setWorkspaceView,
    closeModal,
    ensureWritable,
    maybeApplyRemoteSync,
    isRemoteSyncPending: hasPendingRemoteSync
  });

  registerFocusListPulseHandler(() => renderSessionLog());
  registerPlanPulseHandler(pulsePlanTodayDayline);

  storage.setStatusListener(renderStorageStatus);
  storage.setNoticeListener(showToast);
  storage.setReadOnlyListener(() => {
    showToast('Storage is read-only — changes cannot be saved in an older app version.');
  });
  storage.setWorkspaceReplacedListener((payload) => {
    emitBlockLifecycle('workspace:replaced', payload);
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
  storage.onWriteIdle('remote-sync-retry', scheduleWriteIdleRemoteFlush);

  noteRepo.setChangeListener(() => {
    if (!byId('notes-drawer').hidden) renderNotesDrawer(true);
    if (!byId('data-modal').hidden) renderDataModal();
    invalidateViews(['plan']);
  });
  noteRepo.setCommitListener(() => { renderNotesStatus(); });

  onBlockEvent((...args) => {
    const type = args[0];
    switch (type) {
      case 'workspace:replaced':
        insightsUi.selectedHeatKey = null;
        insightsUi.pinnedBaseKey = null;
        insightsUi.pinnedRhythmKey = null;
        focusUi.daylineSelectedId = null;
        focusUi.igniteFloorIdx = null;
        planUi.selectedBlockId = null;
        clearPendingDayHeadline();
        reconcileUiSelectionsAfterSync();
        resetFocusHeadlineDirty();
        resetPlanHeadlineDirty();
        return;
      case 'block:inscribed':
      case 'block:rated':
        invalidateViews(['plan', 'insights']);
        return;
      case 'block:deleted': {
        const delId = args[1].block.id;
        focusUi.igniteFloorIdx = null;
        if (focusUi.daylineSelectedId === delId) focusUi.daylineSelectedId = null;
        if (planUi.selectedBlockId === delId) planUi.selectedBlockId = null;
        insightsUi.pinnedBaseKey = null;
        insightsUi.pinnedRhythmKey = null;
        invalidateViews(['plan', 'insights']);
        return;
      }
      default:
        assertNever(type, 'BlockLifecycleEvent');
    }
  });
}
