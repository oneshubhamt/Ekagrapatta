/* =========================================================================
 * 7. BROWSER PLATFORM SERVICES (WAKE LOCK, WEB AUDIO & PWA LIFECYCLE)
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
  if (!state.chime) return;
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

  const flushAndReload = () => {
    reloadOnControl = false;
    if (isTimerRunning()) writeLiveTimer();
    storage.flushEmergencySync();
    window.location.reload();
  };

  updateBtn?.addEventListener('click', () => {
    if (!waitingWorker || waitingWorker.state === 'redundant') {
      clearUpdatePrompt();
      return;
    }
    if (waitingWorker.state === 'activated' || navigator.serviceWorker?.controller === waitingWorker) {
      updateBtn.disabled = true;
      flushAndReload();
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
    flushAndReload();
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
