/* =========================================================================
 * 7. BROWSER PLATFORM ORCHESTRATION (LAUNCH PARAMS, NAVIGATION API & PWA)
 * ========================================================================= */
import { SW_ONLINE_COOLDOWN_MS, SW_TRUSTED_POLICY_NAME, SW_UPDATE_CHECK_MS } from '../core/constants';
import { isOneOf, isRecord, isValidIsoDate } from '../core/utils';
import { byButton, byId } from '../core/dom';
import { activeDateKey } from '../core/store';
import { noteRepo, storage } from '../storage/engine';
import {
  checkMidnightRollover,
  gm,
  notesUi,
  planUi,
  resetPlanEventFormState,
  resetPlanSketchFormState,
  resetPlanTransientUi,
  setNotesDrawerState,
  setPlanUiState,
  settingsUi,
  shellUi,
  showToast
} from '../runtime/state';
import { isTimerIdle, writeLiveTimer } from '../timer/engine';
import { getNotesDiaryDateKey } from '../views/notes';
import { WORKSPACE_VIEW_IDS, invalidateViews, setWorkspaceView } from '../views/shell';
import {
  MODAL_IDS, closeModal, flushPendingDayHeadline, getOpenModal, openManualLogModal,
  openNotesDrawer, openRecoveryModal, setFocusMode, toggleNotesSearch
} from '../actions/focus';
import { openSettingsModal, setSettingsTab } from '../actions/settings';
import { openDataModal } from '../actions/data';
import { openGoalManager, setGoalManagerView } from '../actions/goals';
import { openCalendarEventEditor, openPlanSketchEditor } from '../actions/plan';
import type {
  BeforeInstallPromptEvent, EpNavigateEvent, EpNavigation, EpServiceWorkerContainer,
  EpTrustedScriptURL, EpTrustedTypePolicy, ModalId, NavIntent, NavSnapshot,
  NavTransitionDecision, PlatformWindow, WorkspaceViewId
} from '../types/index';

interface LaunchParamsResult { view: WorkspaceViewId | null; action: 'notes' | null; }
interface FallbackNavRecord { idx: number; snap: NavSnapshot; }
interface FallbackNavHistoryState extends NavSnapshot { __epIdx: number; }

export function readLaunchParams(searchStr = window.location?.search || ''): LaunchParamsResult | null {
  if (!searchStr) return null;
  const params = new URLSearchParams(searchStr);
  const rawView = params.get('view');
  const rawAction = params.get('action');
  const view: WorkspaceViewId | null = isOneOf(WORKSPACE_VIEW_IDS, rawView) ? rawView : null;
  const action: 'notes' | null = rawAction === 'notes' ? 'notes' : null;
  if (!view && !action) return null;
  if (window.history?.replaceState && window.location?.protocol !== 'file:') {
    try {
      const cleanUrl = `${window.location.pathname || '/'}${window.location.hash || ''}`;
      window.history.replaceState(null, '', cleanUrl);
    } catch (_err) { /* ignore restricted history contexts */ }
  }
  return { view, action };
}

export function applyLaunchParams(launch: LaunchParamsResult | null | undefined): boolean {
  const parsed = launch;
  if (!parsed || (!parsed.view && !parsed.action)) return false;
  let handled = false;
  if (parsed.view === 'plan' || parsed.view === 'insights' || parsed.view === 'focus') {
    if (parsed.view !== shellUi.activeView) setWorkspaceView(parsed.view);
    handled = true;
  }
  if (parsed.action === 'notes' && !getOpenModal()) {
    openNotesDrawer();
    handled = true;
  }
  return handled;
}

let swTrustedPolicy: EpTrustedTypePolicy | null = null;
export function getSwScriptUrl(url: string): string | EpTrustedScriptURL {
  if (url !== './sw.js') throw new TypeError('Untrusted Service Worker URL');
  const tt = typeof window !== 'undefined' ? (window as PlatformWindow).trustedTypes : null;
  if (!tt || typeof tt.createPolicy !== 'function') return url;
  if (!swTrustedPolicy) {
    swTrustedPolicy = tt.createPolicy(SW_TRUSTED_POLICY_NAME, {
      createScriptURL: (input) => {
        if (input !== './sw.js') throw new TypeError('Blocked Service Worker URL');
        return input;
      }
    });
  }
  return swTrustedPolicy.createScriptURL(url);
}

let pwaEventsAbort: AbortController | null = null;

export function teardownPwaListeners(): void {
  if (pwaEventsAbort) {
    pwaEventsAbort.abort();
    pwaEventsAbort = null;
  }
}

export function initPwa(): void {
  teardownPwaListeners();
  const hasManifest = Boolean(document.querySelector?.('link[rel="manifest"]'));
  if (!hasManifest) return;

  const installBtn = byButton('btn-install-pwa');
  const updateBtn = byButton('btn-pwa-update');
  pwaEventsAbort = new AbortController();
  const { signal } = pwaEventsAbort;

  const pwin = window as PlatformWindow;
  if (pwin.launchQueue && typeof pwin.launchQueue.setConsumer === 'function') {
    pwin.launchQueue.setConsumer((launchParams) => {
      if (signal.aborted || !launchParams?.targetURL || typeof URL !== 'function') return;
      try {
        const parsedUrl = new URL(launchParams.targetURL, window.location?.href || undefined);
        if ((!window.location?.origin || parsedUrl.origin === window.location.origin) && parsedUrl.search) {
          applyLaunchParams(readLaunchParams(parsedUrl.search));
        }
      } catch (_err) { /* ignore malformed launch URLs */ }
    });
  }

  let deferredPrompt: BeforeInstallPromptEvent | null = null;
  let waitingWorker: ServiceWorker | null = null;
  let reloadOnControl = false;
  let swReg: ServiceWorkerRegistration | null = null;
  let lastUpdateCheckAt = navigator.onLine === false ? 0 : Date.now();

  const clearUpdatePrompt = (): void => {
    waitingWorker = null;
    reloadOnControl = false;
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.hidden = true;
    }
  };

  const showUpdate = (worker: ServiceWorker | null): void => {
    if (!worker || !updateBtn || worker === waitingWorker || worker.state === 'redundant') return;
    waitingWorker = worker;
    updateBtn.disabled = false;
    updateBtn.hidden = false;
    worker.addEventListener?.('statechange', () => {
      if (worker === waitingWorker && worker.state === 'redundant') clearUpdatePrompt();
    }, { signal });
  };

  window.addEventListener('beforeinstallprompt', (ev) => {
    const promptEv = ev as BeforeInstallPromptEvent;
    promptEv.preventDefault();
    deferredPrompt = promptEv;
    if (installBtn) installBtn.hidden = false;
  }, { signal });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    if (installBtn) installBtn.hidden = true;
    void storage.requestPersistence(true);
    showToast('Ekagra Patta installed for offline use.');
  }, { signal });

  installBtn?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    const promptEv = deferredPrompt;
    deferredPrompt = null;
    installBtn.hidden = true;
    try {
      await promptEv.prompt();
      const choice = await promptEv.userChoice;
      if (choice?.outcome === 'accepted') showToast('Installing Ekagra Patta…');
    } catch (_err) { /* ignore prompt dismissal errors */ }
  }, { signal });

  const flushAndReload = async (): Promise<void> => {
    reloadOnControl = false;
    flushPendingDayHeadline(true);
    if (!isTimerIdle()) writeLiveTimer();
    try {
      await Promise.race([
        storage.flushPending(),
        new Promise((resolve) => setTimeout(resolve, 1500))
      ]);
    } catch (err) { storage.recordDiagnostic('platform', 'sw-reload-flush', err); }
    window.location.reload();
  };

  updateBtn?.addEventListener('click', () => {
    if (!waitingWorker || waitingWorker.state === 'redundant') {
      clearUpdatePrompt();
      return;
    }
    if (waitingWorker.state === 'activated' || navigator.serviceWorker?.controller === waitingWorker) {
      updateBtn.disabled = true;
      void flushAndReload();
      return;
    }
    reloadOnControl = true;
    updateBtn.disabled = true;
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  }, { signal });

  const proto = window.location?.protocol || '';
  const host = window.location?.hostname || '';
  const canRegisterSw =
    'serviceWorker' in navigator &&
    proto !== 'file:' &&
    (window.isSecureContext || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host));
  if (!canRegisterSw) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloadOnControl) return;
    void flushAndReload();
  }, { signal });

  const checkSwUpdate = (fromOnline = false): void => {
    if (signal.aborted || document.hidden || !swReg || navigator.onLine === false) return;
    const now = Date.now();
    const minGap = fromOnline ? SW_ONLINE_COOLDOWN_MS : SW_UPDATE_CHECK_MS;
    if (now - lastUpdateCheckAt < minGap) return;
    lastUpdateCheckAt = now;
    void swReg.update().catch(() => {});
  };
  document.addEventListener('visibilitychange', () => checkSwUpdate(false), { signal });
  window.addEventListener('pageshow', () => checkSwUpdate(false), { signal });
  window.addEventListener('online', () => checkSwUpdate(true), { signal });

  (navigator.serviceWorker as EpServiceWorkerContainer).register(getSwScriptUrl('./sw.js'), { updateViaCache: 'none' }).then((reg) => {
    if (signal.aborted) return;
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      if (signal.aborted) return;
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (!signal.aborted && installing.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdate(reg.waiting || installing);
        }
      }, { signal });
    }, { signal });
  }).catch((err: unknown) => { storage.recordDiagnostic('platform', 'sw-register', err); });
}

/* ---- Navigation API & History Back/Forward Controller ---- */
let appNavReady = false;
let appNavApplying = false;
let appNavSuppressVt = false;
let appNavPendingIntent: NavIntent | null = null;
let appNavFlushScheduled = false;
let appNavTeardown: (() => void) | null = null;
let appNavFallbackStack: FallbackNavRecord[] = [];
let appNavFallbackIdx = -1;
let appNavSilentPopIdx: number | null = null;
let appNavSilentPopState: NavSnapshot | null = null;
let appNavFallbackSeq = 0;

function getNavigationApi(): EpNavigation | null {
  if (typeof window === 'undefined') return null;
  const loc = window.location;
  if (loc && (loc.protocol === 'file:' || loc.origin === 'null')) return null;
  const nav = (window as PlatformWindow).navigation;
  if (
    nav
    && typeof nav.addEventListener === 'function'
    && typeof nav.navigate === 'function'
    && typeof nav.updateCurrentEntry === 'function'
  ) {
    return nav;
  }
  return null;
}

function isNavSnapshot(val: unknown): val is NavSnapshot {
  return isRecord(val) && val['__epNav'] === 1 && typeof val['view'] === 'string';
}

export function parseNavSnapshot(raw: unknown): NavSnapshot | null {
  return isNavSnapshot(raw) ? raw : null;
}

function isFallbackNavHistoryState(val: unknown): val is FallbackNavHistoryState {
  return isRecord(val) && val['__epNav'] === 1 && typeof val['view'] === 'string' && typeof val['__epIdx'] === 'number';
}

function captureNavSnapshot(): NavSnapshot {
  const openModalEl = getOpenModal();
  const modal: ModalId | null = (openModalEl && isOneOf(MODAL_IDS, openModalEl.id)) ? openModalEl.id : null;
  const selDate = isValidIsoDate(planUi.selectedDateKey) ? planUi.selectedDateKey : activeDateKey;
  const curDate = isValidIsoDate(planUi.cursorDateKey) ? planUi.cursorDateKey : selDate;
  const notesTab = modal === 'notes-drawer' ? notesUi.tab : null;
  return {
    __epNav: 1,
    view: shellUi.activeView,
    focusMode: Boolean(shellUi.focusMode),
    planMode: planUi.mode,
    planDayTab: planUi.dayTab,
    planDate: selDate,
    planCursor: curDate,
    planEditor: planUi.eventFormOpen ? 'event' : (planUi.sketchFormOpen ? 'sketch' : null),
    modal,
    notesTab,
    notesDiaryDate: notesTab === 'diary' ? getNotesDiaryDateKey() : null,
    notesDomainId: notesTab === 'domain' ? (notesUi.pinnedDomainId || null) : null,
    notesSearch: modal === 'notes-drawer' ? Boolean(notesUi.searchOpen) : false,
    settingsTab: modal === 'settings-modal' ? settingsUi.tab : null,
    gmView: modal === 'goal-manager-modal' ? gm.viewMode : null
  };
}

function navSnapshotsEqual(a: NavSnapshot | null, b: NavSnapshot | null): boolean {
  if (!a || !b) return false;
  return a.view === b.view
    && Boolean(a.focusMode) === Boolean(b.focusMode)
    && a.planMode === b.planMode
    && a.planDayTab === b.planDayTab
    && a.planDate === b.planDate
    && a.planCursor === b.planCursor
    && (a.planEditor || null) === (b.planEditor || null)
    && (a.modal || null) === (b.modal || null)
    && (a.notesTab || null) === (b.notesTab || null)
    && (a.notesDiaryDate || null) === (b.notesDiaryDate || null)
    && (a.notesDomainId || null) === (b.notesDomainId || null)
    && Boolean(a.notesSearch) === Boolean(b.notesSearch)
    && (a.settingsTab || null) === (b.settingsTab || null)
    && (a.gmView || null) === (b.gmView || null);
}

function canPopLayerToBase(curState: NavSnapshot | null, prevState: NavSnapshot | null, snap: NavSnapshot): boolean {
  if (!curState || !prevState) return false;
  if (curState.view !== prevState.view || prevState.view !== snap.view) return false;
  if (Boolean(prevState.focusMode) !== Boolean(snap.focusMode)) return false;
  if (curState.modal === 'notes-drawer' && prevState.modal === 'notes-drawer' && snap.modal === 'notes-drawer') {
    const closedNotesSearch = Boolean(curState.notesSearch && !prevState.notesSearch && !snap.notesSearch);
    return closedNotesSearch;
  }
  if (curState.view !== 'plan' || curState.modal || prevState.modal || snap.modal) return false;
  if (prevState.planMode !== snap.planMode || prevState.planDayTab !== snap.planDayTab) return false;
  if ((prevState.planEditor || null) !== (snap.planEditor || null)) return false;
  const closedEditor = Boolean(curState.planEditor && !snap.planEditor);
  const closedWeek = Boolean(curState.planMode === 'week' && snap.planMode === 'month');
  const closedHours = Boolean(curState.planDayTab === 'hours' && snap.planDayTab === 'agenda');
  return closedEditor || closedWeek || closedHours;
}

export function applyNavSnapshot(snap: NavSnapshot | null, opts: { hasUAVisualTransition?: boolean } = {}): boolean {
  if (!snap) return false;
  appNavApplying = true;
  appNavPendingIntent = null;
  appNavFlushScheduled = false;
  if (opts.hasUAVisualTransition) appNavSuppressVt = true;
  try {
    checkMidnightRollover();
    const targetModal = isOneOf(MODAL_IDS, snap.modal) ? snap.modal : null;
    for (const id of MODAL_IDS) {
      if (id !== targetModal && !byId(id).hidden) {
        closeModal(id, { skipNavSync: true });
      }
    }

    const nextView: WorkspaceViewId = isOneOf(WORKSPACE_VIEW_IDS, snap.view) ? snap.view : 'focus';
    const nextFocusMode = nextView === 'focus' && Boolean(snap.focusMode);
    let willOpenPlanEditor = false;

    if (nextView === 'plan') {
      const cleanMode = snap.planMode === 'week' ? 'week' : 'month';
      const cleanTab = snap.planDayTab === 'hours' ? 'hours' : 'agenda';
      const cleanDate = isValidIsoDate(snap.planDate) ? snap.planDate : activeDateKey;
      const cleanCursor = isValidIsoDate(snap.planCursor) ? snap.planCursor : cleanDate;
      setPlanUiState({
        mode: cleanMode,
        dayTab: cleanTab,
        selectedDateKey: cleanDate,
        cursorDateKey: cleanCursor,
        rhythmOpen: false
      });
      if (snap.planEditor !== 'event' && planUi.eventFormOpen) resetPlanEventFormState();
      if (snap.planEditor !== 'sketch' && planUi.sketchFormOpen) resetPlanSketchFormState();
      const curMode = storage.getMode();
      willOpenPlanEditor = curMode !== 'readonly' && curMode !== 'init' && (
        (snap.planEditor === 'event' && !planUi.eventFormOpen)
        || (snap.planEditor === 'sketch' && !planUi.sketchFormOpen)
      );
      if (!willOpenPlanEditor) invalidateViews(['plan']);
    } else if (planUi.eventFormOpen || planUi.sketchFormOpen) {
      resetPlanTransientUi();
    }

    const openRestoredPlanEditor = (): boolean => {
      const opened = snap.planEditor === 'event'
        ? openCalendarEventEditor(null, planUi.selectedDateKey)
        : openPlanSketchEditor(null, planUi.selectedDateKey);
      if (!opened) invalidateViews(['plan']);
      return opened;
    };

    if (shellUi.activeView !== nextView) {
      flushPendingDayHeadline(true);
      const opened = willOpenPlanEditor ? openRestoredPlanEditor() : false;
      const focusRestoredEditor = opened ? (): void => {
        if (snap.planEditor === 'event') setPlanUiState({ evtDraftGoalId: null });
        byId(snap.planEditor === 'event' ? 'plan-event-editor' : 'plan-sketch-editor').scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
        byId(snap.planEditor === 'event' ? 'plan-evt-title' : 'plan-sk-intent').focus();
      } : null;
      setWorkspaceView(nextView, focusRestoredEditor);
    } else if (willOpenPlanEditor) {
      openRestoredPlanEditor();
    }

    if (shellUi.focusMode !== nextFocusMode) {
      setFocusMode(nextFocusMode);
    }

    if (targetModal) {
      const isClosed = byId(targetModal).hidden;
      if (targetModal === 'notes-drawer') {
        const wantTab: 'scratch' | 'domain' | 'diary' = (snap.notesTab === 'domain' || snap.notesTab === 'diary') ? snap.notesTab : 'scratch';
        const wantDiary = wantTab === 'diary' && isValidIsoDate(snap.notesDiaryDate) ? snap.notesDiaryDate : null;
        const wantDom = wantTab === 'domain' && snap.notesDomainId ? snap.notesDomainId : null;
        if (isClosed) {
          openNotesDrawer(wantTab, wantDiary, wantDom);
        } else {
          const targetDiary = wantDiary && wantDiary !== activeDateKey ? wantDiary : null;
          const changed = notesUi.tab !== wantTab
            || (wantTab === 'diary' && notesUi.diaryDateKey !== targetDiary)
            || (wantTab === 'domain' && notesUi.pinnedDomainId !== wantDom);
          if (changed) {
            void noteRepo.flush();
            setNotesDrawerState({
              tab: wantTab,
              ...(wantTab === 'diary' ? { diaryDateKey: targetDiary } : {}),
              pinnedDomainId: wantTab === 'domain' ? wantDom : null
            });
          }
        }
        const wantSearch = Boolean(snap.notesSearch);
        if (notesUi.searchOpen !== wantSearch) toggleNotesSearch(wantSearch);
      } else if (targetModal === 'settings-modal') {
        const wantTab: 'prefs' | 'guide' = snap.settingsTab === 'guide' ? 'guide' : 'prefs';
        if (isClosed) openSettingsModal(wantTab);
        else if (settingsUi.tab !== wantTab) setSettingsTab(wantTab);
      } else if (targetModal === 'goal-manager-modal') {
        const wantGmView: 'manage' | 'archive' = snap.gmView === 'archive' ? 'archive' : 'manage';
        if (isClosed) openGoalManager(false);
        if (gm.viewMode !== wantGmView) setGoalManagerView(wantGmView);
      } else if (targetModal === 'data-modal') {
        if (isClosed) openDataModal(false);
      } else if (targetModal === 'manual-log-modal') {
        if (isClosed) openManualLogModal();
      } else if (targetModal === 'recovery-modal') {
        if (isClosed) openRecoveryModal();
      }
    }
    return true;
  } finally {
    appNavApplying = false;
    appNavSuppressVt = false;
  }
}

export function classifyNavTransition(
  intent: NavIntent,
  curSnap: NavSnapshot | null,
  prevSnap: NavSnapshot | null,
  nextSnap: NavSnapshot
): NavTransitionDecision {
  if (curSnap && navSnapshotsEqual(curSnap, nextSnap)) {
    return { action: 'noop', dateSyncedPop: false };
  }
  const closedModal = Boolean(curSnap && curSnap.modal && !nextSnap.modal);
  const exactPrevMatch = Boolean(prevSnap && navSnapshotsEqual(prevSnap, nextSnap));
  const dateSyncedPop = !exactPrevMatch && intent === 'pop-if-match' && canPopLayerToBase(curSnap, prevSnap, nextSnap);
  if (((intent === 'pop-if-match' || closedModal) && exactPrevMatch) || dateSyncedPop) {
    return { action: 'pop', dateSyncedPop };
  }
  if (intent === 'replace' || intent === 'pop-if-match' || closedModal) {
    return { action: 'replace', dateSyncedPop: false };
  }
  return { action: 'push', dateSyncedPop: false };
}

export function flushAppNav(): boolean {
  appNavFlushScheduled = false;
  if (!appNavReady || appNavApplying || !appNavPendingIntent) {
    appNavPendingIntent = null;
    return false;
  }
  const nav = getNavigationApi();
  if (!nav && appNavSilentPopIdx !== null) return false;
  const intent = appNavPendingIntent;
  appNavPendingIntent = null;
  const snap = captureNavSnapshot();
  if (nav) {
    const cur = nav.currentEntry;
    const curState = parseNavSnapshot(cur?.getState?.());
    const entries = typeof nav.entries === 'function' ? nav.entries() : [];
    const prev = (cur && cur.index > 0) ? entries[cur.index - 1] : null;
    const prevState = parseNavSnapshot(prev?.getState?.());
    const decision = classifyNavTransition(intent, curState, prevState, snap);
    if (decision.action === 'noop') return false;
    if (decision.action === 'pop') {
      try {
        const info = decision.dateSyncedPop ? { epSource: 'silent-pop', epUpdateState: snap } : { epSource: 'silent-pop' };
        const res = nav.back({ info });
        res?.committed?.catch?.(() => {});
        res?.finished?.catch?.(() => {});
        return true;
      } catch (_err) { /* fall through to updateCurrentEntry */ }
    }
    if (decision.action === 'replace' || decision.action === 'pop') {
      try {
        nav.updateCurrentEntry({ state: snap });
        return true;
      } catch (_err) { return false; }
    }
    try {
      const targetUrl = window.location?.href || './';
      const res = nav.navigate(targetUrl, { state: snap, history: 'push', info: { epSource: 'push' } });
      res?.committed?.catch?.(() => {});
      res?.finished?.catch?.(() => {});
      return true;
    } catch (_err) { return false; }
  }

  const curRec = appNavFallbackIdx >= 0 ? appNavFallbackStack[appNavFallbackIdx] : null;
  const prevRec = appNavFallbackIdx > 0 ? appNavFallbackStack[appNavFallbackIdx - 1] : null;
  const decision = classifyNavTransition(intent, curRec?.snap ?? null, prevRec?.snap ?? null, snap);
  if (decision.action === 'noop') return false;
  if (decision.action === 'pop' && prevRec && typeof window.history?.back === 'function') {
    const savedPrevRec = prevRec;
    appNavSilentPopIdx = prevRec.idx;
    appNavSilentPopState = decision.dateSyncedPop ? snap : null;
    appNavFallbackIdx -= 1;
    if (decision.dateSyncedPop) appNavFallbackStack[appNavFallbackIdx] = { idx: prevRec.idx, snap };
    try {
      window.history.back();
      return true;
    } catch (_err) {
      appNavSilentPopIdx = null;
      appNavSilentPopState = null;
      if (decision.dateSyncedPop) appNavFallbackStack[appNavFallbackIdx] = savedPrevRec;
      appNavFallbackIdx += 1;
    }
  }
  if (decision.action === 'replace' || decision.action === 'pop' || appNavFallbackIdx < 0) {
    const idx = curRec ? curRec.idx : ++appNavFallbackSeq;
    const rec = { idx, snap };
    if (appNavFallbackIdx < 0) {
      appNavFallbackStack = [rec];
      appNavFallbackIdx = 0;
    } else {
      appNavFallbackStack[appNavFallbackIdx] = rec;
    }
    try { window.history?.replaceState?.({ ...snap, __epIdx: idx }, ''); } catch (_err) { /* ignore */ }
    return true;
  }
  const nextIdx = ++appNavFallbackSeq;
  appNavFallbackStack = appNavFallbackStack.slice(0, appNavFallbackIdx + 1);
  appNavFallbackStack.push({ idx: nextIdx, snap });
  appNavFallbackIdx = appNavFallbackStack.length - 1;
  try { window.history?.pushState?.({ ...snap, __epIdx: nextIdx }, ''); } catch (_err) { /* ignore */ }
  return true;
}

export function syncAppNavImpl(intent: NavIntent = 'push'): void {
  if (!appNavReady || appNavApplying) return;
  const rank: Record<NavIntent, number> = { replace: 1, 'pop-if-match': 2, push: 3 };
  if (!appNavPendingIntent || (rank[intent] || 0) >= (rank[appNavPendingIntent] || 0)) {
    appNavPendingIntent = intent;
  }
  if (appNavFlushScheduled) return;
  appNavFlushScheduled = true;
  Promise.resolve().then(flushAppNav);
}

export function teardownAppNavigation(): void {
  if (typeof appNavTeardown === 'function') {
    appNavTeardown();
    appNavTeardown = null;
  }
  appNavReady = false;
  appNavApplying = false;
  appNavSuppressVt = false;
  appNavPendingIntent = null;
  appNavFlushScheduled = false;
  appNavFallbackStack = [];
  appNavFallbackIdx = -1;
  appNavSilentPopIdx = null;
  appNavSilentPopState = null;
}

export function initAppNavigation(): 'navigation' | 'history' | 'none' {
  teardownAppNavigation();
  const initialSnap = captureNavSnapshot();
  const nav = getNavigationApi();
  if (nav) {
    try { nav.updateCurrentEntry({ state: initialSnap }); } catch (_err) { /* ignore */ }
    const onNavigate = (ev: EpNavigateEvent): void => {
      if (!ev || !ev.canIntercept || ev.downloadRequest || ev.formData) return;
      if (ev.navigationType === 'reload') return;
      const info = isRecord(ev.info) ? ev.info : null;
      const src = info?.['epSource'];
      const destState = parseNavSnapshot(ev.destination?.getState?.());
      const interceptWith = (handler: () => void): void => {
        try {
          ev.intercept({ focusReset: 'manual', scroll: 'manual', handler });
        } catch (_err) {
          ev.intercept({ handler });
        }
      };
      if (src === 'push' || src === 'silent-pop') {
        const nextSnap = parseNavSnapshot(info?.['epUpdateState']);
        interceptWith(() => {
          if (nextSnap) {
            try { nav.updateCurrentEntry({ state: nextSnap }); } catch (_err) { /* ignore */ }
          }
        });
        return;
      }
      if (!destState) return;
      interceptWith(() => {
        applyNavSnapshot(destState, { hasUAVisualTransition: Boolean(ev.hasUAVisualTransition) });
      });
    };
    nav.addEventListener('navigate', onNavigate);
    appNavTeardown = () => { nav.removeEventListener?.('navigate', onNavigate); };
    appNavReady = true;
    return 'navigation';
  }

  if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') {
    return 'none';
  }
  const initIdx = ++appNavFallbackSeq;
  appNavFallbackStack = [{ idx: initIdx, snap: initialSnap }];
  appNavFallbackIdx = 0;
  try { window.history.replaceState({ ...initialSnap, __epIdx: initIdx }, ''); } catch (_err) { /* ignore */ }
  const onPopState = (ev: PopStateEvent): void => {
    const st: unknown = ev?.state;
    if (!isFallbackNavHistoryState(st)) return;
    if (appNavSilentPopIdx !== null && st.__epIdx === appNavSilentPopIdx) {
      const nextSnap = appNavSilentPopState;
      appNavSilentPopIdx = null;
      appNavSilentPopState = null;
      if (nextSnap) {
        const idx = appNavFallbackStack.findIndex((r) => r.idx === st.__epIdx);
        if (idx >= 0) appNavFallbackStack[idx] = { idx: st.__epIdx, snap: nextSnap };
        try { window.history?.replaceState?.({ ...nextSnap, __epIdx: st.__epIdx }, ''); } catch (_err) { /* ignore */ }
      }
      if (appNavPendingIntent && !appNavFlushScheduled) {
        appNavFlushScheduled = true;
        Promise.resolve().then(flushAppNav);
      }
      return;
    }
    appNavSilentPopIdx = null;
    appNavSilentPopState = null;
    const found = appNavFallbackStack.findIndex((r) => r.idx === st.__epIdx);
    if (found >= 0) appNavFallbackIdx = found;
    applyNavSnapshot(st);
  };
  window.addEventListener('popstate', onPopState);
  appNavTeardown = () => { window.removeEventListener?.('popstate', onPopState); };
  appNavReady = true;
  return 'history';
}

export function isAppNavVtSuppressedImpl(): boolean {
  return appNavSuppressVt;
}
