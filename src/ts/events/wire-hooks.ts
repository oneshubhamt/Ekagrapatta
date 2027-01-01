/* =========================================================================
 * 8C. CENTRALIZED APP COMPOSITION ROOT (NON-NULLABLE IOC HOOK WIRING)
 * ========================================================================= */
import { assertNever } from '../core/utils';
import { byId } from '../core/dom';
import { registerStoreHooks } from '../core/store';
import { resetCalendarCaches } from '../core/calendar';
import { resetSelectorCaches } from '../core/selectors';
import { resetAnalyticsCaches } from '../core/analytics';
import { noteRepo, storage } from '../storage/engine';
import {
  emitBlockLifecycle,
  focusUi,
  onBlockEvent,
  planUi,
  registerCacheReset,
  registerRuntimeHooks,
  setFocusUiState,
  setInsightsFilters,
  setPlanUiState,
  shellUi,
  showToast
} from '../runtime/state';
import {
  registerRuntimeResetHook,
  registerTimerRuntime
} from '../runtime/container';
import { disposeCues } from '../runtime/cues';
import {
  clearStagedPlannedBlock,
  detachTimerForProfileSwitch,
  getTimer,
  isRecoveryMode,
  isTimerIdle,
  isTimerOvertime,
  isTimerRunning,
  patchTimerState,
  pauseTimer,
  registerTimerHooks,
  resetTimer
} from '../timer/engine';
import {
  registerFocusListPulseHandler,
  registerPlanPulseHandler,
  renderDaylinePulse,
  renderTodayDayline,
  resetDaylinePulseCache
} from '../views/dayline';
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
  resetFocusRenderCache,
  syncFocusDoneButton,
  syncIntentPin
} from '../views/focus';
import { renderGoalManager } from '../views/goal-manager';
import { registerModalMountHooks, renderDataModal, resetMountedModals } from '../views/modals';
import {
  cancelNotesSearchPending,
  getActiveFocusedDiaryNoteKey,
  renderNotesDrawer,
  renderNotesStatus
} from '../views/notes';
import { resetInsightsChartCache } from '../views/insights-charts';
import { resetPlanViewCaches } from '../views/plan-views';
import { pulsePlanTodayDayline } from '../views/plan-sheet';
import {
  applyVoiceCopy,
  clearToastTimer,
  invalidateViews,
  markDependentViewsDirty,
  renderActiveViewIf,
  renderStorageStatus,
  resetReactiveScheduler,
  runViewTransition,
  scheduleReactiveRender,
  scheduleReactiveSurface,
  setWorkspaceView,
  showToastImpl,
  syncFocusIfActive
} from '../views/shell';
import {
  clearLastFocusedModalTrigger,
  clearPendingDayHeadline,
  clearPendingRemoteSync,
  closeModal,
  ensureWritable,
  flushPendingRemoteSync,
  hasPendingRemoteSync,
  maybeApplyRemoteSync,
  reconcileUiSelectionsAfterSync,
  scheduleWriteIdleRemoteFlush
} from '../actions/focus';
import {
  isAppNavVtSuppressedImpl,
  syncAppNavImpl,
  teardownAppNavigation,
  teardownPwaListeners
} from '../platform/pwa';
import { clearRemoteSyncBlurTimer, clearStaleWakeTimer, resetFocusHeadlineDirty, teardownModalEvents, wireModalEventsOnce } from './core';
import { clearTemporalUiTimers, resetPlanHeadlineDirty, teardownDomEvents } from './temporal';
import type { Unsubscribe } from '../types/index';

let appHooksWired = false;
let unsubAppBlockEvent: Unsubscribe | null = null;

function resetAppHooksWired(): void {
  if (unsubAppBlockEvent) {
    unsubAppBlockEvent();
    unsubAppBlockEvent = null;
  }
  appHooksWired = false;
}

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
    isNavVtSuppressed: isAppNavVtSuppressedImpl,
    onUiSurfaceDirty: scheduleReactiveSurface
  });

  registerTimerHooks({
    renderDaylinePulse,
    renderTodayDayline,
    renderTodayDaylineIfStream: () => {
      if (focusUi.daylineMode === 'stream') renderTodayDayline();
    },
    onStageTransition: (usedVt) => {
      setFocusUiState({ skipMorphOnce: usedVt });
      try {
        invalidateViews(['focus', 'plan', 'insights']);
      } finally {
        setFocusUiState({ skipMorphOnce: false });
      }
    },
    onFloorBlockIgnited: (blockIdx) => {
      setFocusUiState({ igniteFloorIdx: blockIdx });
    },
    onTimerStartVeil: (phase, fullRender) => {
      if (focusUi.intervalsOpen) {
        setFocusUiState({ intervalsOpen: false });
        if (!fullRender) renderDurations();
      }
      if (phase === 'rest' && focusUi.restListOpen) {
        setFocusUiState({ restListOpen: false });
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

  registerModalMountHooks({ wireModalEventsOnce, teardownModalEvents, applyVoiceCopy });
  registerFocusListPulseHandler(() => renderSessionLog());
  registerPlanPulseHandler(pulsePlanTodayDayline);

  registerCacheReset(resetCalendarCaches);
  registerCacheReset(resetSelectorCaches);
  registerCacheReset(resetAnalyticsCaches);
  registerCacheReset(resetDaylinePulseCache);
  registerCacheReset(resetFocusRenderCache);
  registerCacheReset(resetInsightsChartCache);
  registerCacheReset(resetPlanViewCaches);

  registerTimerRuntime({
    getState: getTimer,
    patch: patchTimerState,
    reset: resetTimer,
    detachForProfileSwitch: detachTimerForProfileSwitch,
    isRunning: isTimerRunning,
    isIdle: isTimerIdle,
    isOvertime: isTimerOvertime,
    isRecovery: isRecoveryMode
  });

  registerRuntimeResetHook('modals', resetMountedModals, 'dispose');
  registerRuntimeResetHook('reactive-scheduler', resetReactiveScheduler, 'both');
  registerRuntimeResetHook('pending-remote-sync', clearPendingRemoteSync, 'both');
  registerRuntimeResetHook('pending-headline', clearPendingDayHeadline, 'both');
  registerRuntimeResetHook('modal-trigger', clearLastFocusedModalTrigger, 'both');
  registerRuntimeResetHook('focus-headline-dirty', resetFocusHeadlineDirty, 'both');
  registerRuntimeResetHook('plan-headline-dirty', resetPlanHeadlineDirty, 'both');
  registerRuntimeResetHook('remote-sync-blur-timer', clearRemoteSyncBlurTimer, 'both');
  registerRuntimeResetHook('stale-wake-timer', clearStaleWakeTimer, 'both');
  registerRuntimeResetHook('temporal-ui-timers', clearTemporalUiTimers, 'both');
  registerRuntimeResetHook('toast-timer', () => clearToastTimer(true), 'both');
  registerRuntimeResetHook('cues', disposeCues, 'dispose');
  registerRuntimeResetHook('dom-events', teardownDomEvents, 'dispose');
  registerRuntimeResetHook('pwa-listeners', teardownPwaListeners, 'dispose');
  registerRuntimeResetHook('navigation', teardownAppNavigation, 'dispose');
  registerRuntimeResetHook('wire-hooks', resetAppHooksWired, 'dispose');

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
      renderActiveViewIf(['plan', 'insights']);
    }
  });
  storage.setRemoteSyncListener((msg) => {
    void maybeApplyRemoteSync(msg || null);
  });
  storage.setTimerActiveProvider(() => !isTimerIdle());
  storage.setRemoteTimerListener((msg) => {
    const phaseLabel = msg?.phase === 'rest' ? 'Rest' : 'Focus';
    if (isTimerRunning()) {
      pauseTimer({ keepLiveTimer: true, statusMsg: `Paused here — ${phaseLabel} timer started in another tab.` });
      showToast(`Timer paused here (${phaseLabel} running in another tab).`);
    } else if (!isTimerIdle()) {
      resetTimer({ keepLiveTimer: true, statusMsg: `Cleared here — ${phaseLabel} timer started in another tab.` });
      showToast(`Paused timer cleared here (${phaseLabel} started in another tab).`);
    }
  });
  storage.onWriteIdle('remote-sync-retry', scheduleWriteIdleRemoteFlush);
  storage.onSliceChange('shell-views', (slices, source, meta) => {
    if (source === 'mutate' || (source === 'replaceAll' && !meta?.skipReactiveRender)) {
      scheduleReactiveRender(slices, meta);
    } else if (source === 'hydrate-older' && meta?.affectsViews !== false) {
      markDependentViewsDirty(slices);
    }
  });

  noteRepo.setChangeListener(() => {
    if (!byId('notes-drawer').hidden) renderNotesDrawer(true);
    if (!byId('data-modal').hidden) renderDataModal();
    invalidateViews(['plan']);
  });
  noteRepo.setCommitListener(() => { renderNotesStatus(); });

  unsubAppBlockEvent = onBlockEvent((...args) => {
    const type = args[0];
    switch (type) {
      case 'workspace:replaced':
        setInsightsFilters({ selectedHeatKey: null, pinnedBaseKey: null, pinnedRhythmKey: null });
        setFocusUiState({ daylineSelectedId: null, igniteFloorIdx: null });
        setPlanUiState({ selectedBlockId: null });
        clearPendingRemoteSync();
        clearPendingDayHeadline();
        reconcileUiSelectionsAfterSync();
        resetFocusHeadlineDirty();
        resetPlanHeadlineDirty();
        return;
      case 'block:inscribed':
      case 'block:rated':
        return;
      case 'block:deleted': {
        const delId = args[1].block.id;
        setFocusUiState({
          igniteFloorIdx: null,
          ...(focusUi.daylineSelectedId === delId ? { daylineSelectedId: null } : {})
        });
        if (planUi.selectedBlockId === delId) setPlanUiState({ selectedBlockId: null });
        setInsightsFilters({ pinnedBaseKey: null, pinnedRhythmKey: null });
        return;
      }
      default:
        assertNever(type, 'BlockLifecycleEvent');
    }
  });
}
