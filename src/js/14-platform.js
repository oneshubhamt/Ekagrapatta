/* =========================================================================
 * 7. BROWSER PLATFORM SERVICES (WAKE LOCK, WEB AUDIO, NAVIGATION API & PWA)
 * ========================================================================= */
let wakeLock = null;
let wakeLockPending = false;
async function acquireWakeLock() {
  if (!isTimerRunning() || document.hidden || wakeLock || wakeLockPending || !navigator.wakeLock?.request) return;
  wakeLockPending = true;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (!isTimerRunning() || document.hidden || wakeLock) {
      sentinel.release().catch(() => {});
      return;
    }
    wakeLock = sentinel;
    sentinel.addEventListener('release', () => {
      if (wakeLock === sentinel) wakeLock = null;
    });
  } catch (_err) {
    /* ignore */
  } finally {
    wakeLockPending = false;
  }
}
function releaseWakeLock() {
  if (!wakeLock) return;
  const ref = wakeLock;
  wakeLock = null;
  ref.release().catch(() => {});
}

let audioCtx = null;
function ensureAudioCtx() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      const p = audioCtx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    return audioCtx;
  } catch (_err) { return null; }
}
function playChime(kind) {
  if (!state.device.chime) return;
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    (kind === 'focus-done' ? [523.25, 659.25] : [440]).forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.22);
      gain.gain.setValueAtTime(0.0001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.13, now + i * 0.22 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 1.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 1.3);
    });
  } catch (_err) { /* ignore */ }
}

function readLaunchParams(searchStr = window.location?.search || '') {
  if (!searchStr) return null;
  const params = new URLSearchParams(searchStr);
  const rawView = params.get('view');
  const rawAction = params.get('action');
  const view = (rawView === 'plan' || rawView === 'insights' || rawView === 'focus') ? rawView : null;
  const action = rawAction === 'notes' ? 'notes' : null;
  if (!view && !action) return null;
  if (window.history?.replaceState && window.location?.protocol !== 'file:') {
    try {
      const cleanUrl = `${window.location.pathname || '/'}${window.location.hash || ''}`;
      window.history.replaceState(null, '', cleanUrl);
    } catch (_err) { /* ignore restricted history contexts */ }
  }
  return { view, action };
}

function applyLaunchParams(launch) {
  const parsed = typeof launch === 'string' ? readLaunchParams(launch) : launch;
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

let swTrustedPolicy = null;
function getSwScriptUrl(url) {
  if (url !== './sw.js') throw new TypeError('Untrusted Service Worker URL');
  const tt = typeof window !== 'undefined' ? window.trustedTypes : null;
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

function initPwa() {
  const installBtn = byId('btn-install-pwa');
  const updateBtn = byId('btn-pwa-update');
  const hasManifest = Boolean(document.querySelector?.('link[rel="manifest"]'));
  if (!hasManifest) return;

  if (window.launchQueue && typeof window.launchQueue.setConsumer === 'function') {
    window.launchQueue.setConsumer((launchParams) => {
      if (!launchParams?.targetURL || typeof URL !== 'function') return;
      try {
        const parsedUrl = new URL(launchParams.targetURL, window.location?.href || undefined);
        if ((!window.location?.origin || parsedUrl.origin === window.location.origin) && parsedUrl.search) {
          applyLaunchParams(parsedUrl.search);
        }
      } catch (_err) { /* ignore malformed launch URLs */ }
    });
  }

  let deferredPrompt = null;
  let waitingWorker = null;
  let reloadOnControl = false;
  let swReg = null;
  let lastUpdateCheckAt = navigator.onLine === false ? 0 : Date.now();

  const clearUpdatePrompt = () => {
    waitingWorker = null;
    reloadOnControl = false;
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.hidden = true;
    }
  };

  const showUpdate = (worker) => {
    if (!worker || !updateBtn || worker === waitingWorker || worker.state === 'redundant') return;
    waitingWorker = worker;
    updateBtn.disabled = false;
    updateBtn.hidden = false;
    worker.addEventListener?.('statechange', () => {
      if (worker === waitingWorker && worker.state === 'redundant') clearUpdatePrompt();
    });
  };

  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredPrompt = ev;
    if (installBtn) installBtn.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    if (installBtn) installBtn.hidden = true;
    void storage.requestPersistence(true);
    showToast('Ekagra Patta installed for offline use.');
  });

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
  });

  const flushAndReload = async () => {
    reloadOnControl = false;
    if (isTimerRunning()) writeLiveTimer();
    try {
      await Promise.race([
        storage.flushPending(),
        new Promise((resolve) => setTimeout(resolve, 1500))
      ]);
    } catch (_err) { /* proceed to reload */ }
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
  });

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
  });

  const checkSwUpdate = (fromOnline = false) => {
    if (document.hidden || !swReg || navigator.onLine === false) return;
    const now = Date.now();
    const minGap = fromOnline ? SW_ONLINE_COOLDOWN_MS : SW_UPDATE_CHECK_MS;
    if (now - lastUpdateCheckAt < minGap) return;
    lastUpdateCheckAt = now;
    void swReg.update().catch(() => {});
  };
  document.addEventListener('visibilitychange', () => checkSwUpdate(false));
  window.addEventListener('online', () => checkSwUpdate(true));

  navigator.serviceWorker.register(getSwScriptUrl('./sw.js'), { updateViaCache: 'none' }).then((reg) => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdate(reg.waiting || installing);
        }
      });
    });
  }).catch(() => { /* ignore SW registration failures */ });
}

/* ---- Navigation API & History Back/Forward Controller ---- */
let appNavReady = false;
let appNavApplying = false;
let appNavSuppressVt = false;
let appNavPendingIntent = null; // null | 'push' | 'replace' | 'pop-if-match'
let appNavFlushScheduled = false;
let appNavTeardown = null;
let appNavFallbackStack = [];
let appNavFallbackIdx = -1;
let appNavSilentPopIdx = null;
let appNavSilentPopState = null;
let appNavFallbackSeq = 0;

function getNavigationApi() {
  if (typeof window === 'undefined') return null;
  const loc = window.location;
  if (loc && (loc.protocol === 'file:' || loc.origin === 'null')) return null;
  const nav = window.navigation;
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

function isNavSnapshot(val) {
  return Boolean(val && typeof val === 'object' && val.__epNav === 1);
}

function captureNavSnapshot() {
  const openModalEl = getOpenModal();
  const modal = openModalEl ? openModalEl.id : null;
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

function navSnapshotsEqual(a, b) {
  if (!isNavSnapshot(a) || !isNavSnapshot(b)) return false;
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

function canPopPlanLayerToBase(curState, prevState, snap) {
  if (!isNavSnapshot(curState) || !isNavSnapshot(prevState) || !isNavSnapshot(snap)) return false;
  if (curState.view !== 'plan' || prevState.view !== 'plan' || snap.view !== 'plan') return false;
  if (curState.modal || prevState.modal || snap.modal) return false;
  if (Boolean(prevState.focusMode) !== Boolean(snap.focusMode)) return false;
  if (prevState.planMode !== snap.planMode || prevState.planDayTab !== snap.planDayTab) return false;
  if ((prevState.planEditor || null) !== (snap.planEditor || null)) return false;
  const closedEditor = Boolean(curState.planEditor && !snap.planEditor);
  const closedWeek = Boolean(curState.planMode === 'week' && snap.planMode === 'month');
  return closedEditor || closedWeek;
}

function applyNavSnapshot(snap, opts = {}) {
  if (!isNavSnapshot(snap)) return false;
  appNavApplying = true;
  appNavPendingIntent = null;
  appNavFlushScheduled = false;
  if (opts.hasUAVisualTransition) appNavSuppressVt = true;
  try {
    const targetModal = MODAL_IDS.includes(snap.modal) ? snap.modal : null;
    for (const id of MODAL_IDS) {
      if (id !== targetModal && !byId(id).hidden) {
        closeModal(id, { skipNavSync: true });
      }
    }

    const nextView = Object.prototype.hasOwnProperty.call(WORKSPACE_VIEWS, snap.view) ? snap.view : 'focus';
    const nextFocusMode = nextView === 'focus' && Boolean(snap.focusMode);

    if (nextView === 'plan') {
      const cleanMode = snap.planMode === 'week' ? 'week' : 'month';
      const cleanTab = snap.planDayTab === 'hours' ? 'hours' : 'agenda';
      const cleanDate = isValidIsoDate(snap.planDate) ? snap.planDate : activeDateKey;
      const cleanCursor = isValidIsoDate(snap.planCursor) ? snap.planCursor : cleanDate;
      planUi.mode = cleanMode;
      planUi.dayTab = cleanTab;
      planUi.selectedDateKey = cleanDate;
      planUi.cursorDateKey = cleanCursor;
      planUi.rhythmOpen = false;
      if (snap.planEditor !== 'event' && planUi.eventFormOpen) resetPlanEventFormState();
      if (snap.planEditor !== 'sketch' && planUi.sketchFormOpen) {
        planUi.sketchFormOpen = false;
        planUi.editingBlockId = null;
        planUi.sketchDraftStartMin = null;
      }
      shellUi.dirtyViews.add('plan');
    } else if (planUi.eventFormOpen || planUi.sketchFormOpen) {
      resetPlanTransientUi();
    }

    if (shellUi.activeView !== nextView) {
      setWorkspaceView(nextView);
    } else if (nextView === 'plan') {
      renderPlanView();
    }

    if (nextView === 'plan' && storage.getMode() !== 'readonly') {
      if (snap.planEditor === 'event' && !planUi.eventFormOpen) openCalendarEventEditor(null, planUi.selectedDateKey);
      else if (snap.planEditor === 'sketch' && !planUi.sketchFormOpen) openPlanSketchEditor(null, planUi.selectedDateKey);
    }

    if (shellUi.focusMode !== nextFocusMode) {
      setFocusMode(nextFocusMode);
    }

    if (targetModal) {
      const isClosed = byId(targetModal).hidden;
      if (targetModal === 'notes-drawer') {
        const wantTab = (snap.notesTab === 'domain' || snap.notesTab === 'diary') ? snap.notesTab : 'scratch';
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
            notesUi.tab = wantTab;
            if (wantTab === 'diary') notesUi.diaryDateKey = targetDiary;
            notesUi.pinnedDomainId = wantTab === 'domain' ? wantDom : null;
            renderNotesDrawer(true);
          }
        }
        const wantSearch = Boolean(snap.notesSearch);
        if (notesUi.searchOpen !== wantSearch) toggleNotesSearch(wantSearch);
      } else if (targetModal === 'settings-modal') {
        const wantTab = snap.settingsTab === 'guide' ? 'guide' : 'prefs';
        if (isClosed) openSettingsModal(wantTab);
        else if (settingsUi.tab !== wantTab) setSettingsTab(wantTab);
      } else if (targetModal === 'goal-manager-modal') {
        const wantGmView = snap.gmView === 'archive' ? 'archive' : 'manage';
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

function flushAppNav() {
  appNavFlushScheduled = false;
  const intent = appNavPendingIntent;
  appNavPendingIntent = null;
  if (!appNavReady || appNavApplying || !intent) return false;
  const snap = captureNavSnapshot();
  const nav = getNavigationApi();
  if (nav) {
    const cur = nav.currentEntry;
    const curState = cur?.getState?.();
    if (isNavSnapshot(curState) && navSnapshotsEqual(curState, snap)) return false;
    const entries = typeof nav.entries === 'function' ? nav.entries() : [];
    const prev = (cur && cur.index > 0) ? entries[cur.index - 1] : null;
    const prevState = prev?.getState?.();
    const closedModal = Boolean(isNavSnapshot(curState) && curState.modal && !snap.modal);
    const exactPrevMatch = isNavSnapshot(prevState) && navSnapshotsEqual(prevState, snap);
    const dateSyncedPop = !exactPrevMatch && intent === 'pop-if-match' && canPopPlanLayerToBase(curState, prevState, snap);
    if (((intent === 'pop-if-match' || closedModal) && exactPrevMatch) || dateSyncedPop) {
      try {
        const info = dateSyncedPop ? { epSource: 'silent-pop', epUpdateState: snap } : { epSource: 'silent-pop' };
        const res = nav.back({ info });
        res?.committed?.catch?.(() => {});
        res?.finished?.catch?.(() => {});
        return true;
      } catch (_err) { /* fall through to updateCurrentEntry */ }
    }
    if (intent === 'replace' || intent === 'pop-if-match' || closedModal) {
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
  if (curRec && navSnapshotsEqual(curRec.snap, snap)) return false;
  const prevRec = appNavFallbackIdx > 0 ? appNavFallbackStack[appNavFallbackIdx - 1] : null;
  const closedModal = Boolean(curRec?.snap?.modal && !snap.modal);
  const exactPrevMatch = Boolean(prevRec && navSnapshotsEqual(prevRec.snap, snap));
  const dateSyncedPop = !exactPrevMatch && intent === 'pop-if-match' && canPopPlanLayerToBase(curRec?.snap, prevRec?.snap, snap);
  if ((((intent === 'pop-if-match' || closedModal) && exactPrevMatch) || dateSyncedPop) && typeof window.history?.back === 'function') {
    appNavSilentPopIdx = prevRec.idx;
    appNavSilentPopState = dateSyncedPop ? snap : null;
    appNavFallbackIdx -= 1;
    try {
      window.history.back();
      return true;
    } catch (_err) {
      appNavSilentPopIdx = null;
      appNavSilentPopState = null;
      appNavFallbackIdx += 1;
    }
  }
  if (intent === 'replace' || intent === 'pop-if-match' || closedModal || appNavFallbackIdx < 0) {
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

function syncAppNav(intent = 'push') {
  if (!appNavReady || appNavApplying) return;
  const rank = { replace: 1, 'pop-if-match': 2, push: 3 };
  if (!appNavPendingIntent || (rank[intent] || 0) >= (rank[appNavPendingIntent] || 0)) {
    appNavPendingIntent = intent;
  }
  if (appNavFlushScheduled) return;
  appNavFlushScheduled = true;
  Promise.resolve().then(flushAppNav);
}

function teardownAppNavigation() {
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

function initAppNavigation() {
  teardownAppNavigation();
  const initialSnap = captureNavSnapshot();
  const nav = getNavigationApi();
  if (nav) {
    try { nav.updateCurrentEntry({ state: initialSnap }); } catch (_err) { /* ignore */ }
    const onNavigate = (ev) => {
      if (!ev || !ev.canIntercept || ev.downloadRequest || ev.formData) return;
      if (ev.navigationType === 'reload') return;
      const src = ev.info?.epSource;
      const destState = ev.destination?.getState?.();
      const interceptWith = (handler) => {
        try {
          ev.intercept({ focusReset: 'manual', scroll: 'manual', handler });
        } catch (_err) {
          ev.intercept({ handler });
        }
      };
      if (src === 'push' || src === 'silent-pop') {
        const nextSnap = ev.info?.epUpdateState;
        interceptWith(() => {
          if (isNavSnapshot(nextSnap)) {
            try { nav.updateCurrentEntry({ state: nextSnap }); } catch (_err) { /* ignore */ }
          }
        });
        return;
      }
      if (!isNavSnapshot(destState)) return;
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
  const onPopState = (ev) => {
    const st = ev?.state;
    if (!isNavSnapshot(st)) return;
    if (appNavSilentPopIdx !== null && st.__epIdx === appNavSilentPopIdx) {
      const nextSnap = appNavSilentPopState;
      appNavSilentPopIdx = null;
      appNavSilentPopState = null;
      if (isNavSnapshot(nextSnap)) {
        const idx = appNavFallbackStack.findIndex((r) => r.idx === st.__epIdx);
        if (idx >= 0) appNavFallbackStack[idx] = { idx: st.__epIdx, snap: nextSnap };
        try { window.history?.replaceState?.({ ...nextSnap, __epIdx: st.__epIdx }, ''); } catch (_err) { /* ignore */ }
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
