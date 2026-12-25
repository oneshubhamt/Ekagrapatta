/* =========================================================================
 * 9. BOOTSTRAP
 * ========================================================================= */
const bootDevicePrefs = readDevicePrefs();
if (bootDevicePrefs) state.device = sanitizeDevicePrefs(bootDevicePrefs, state.device);
const pendingLaunch = readLaunchParams();
renderAll();
initPwa();
startCalendarGuard();
storage.hydrate().then(async () => {
  wireEvents();
  checkMidnightRollover();
  if (!isTimerRunning() && isTimerIdle() && !isRecoveryMode()) {
    syncIdleTimerFromState(false);
    try {
      if (!(await restoreLiveTimerIfUnowned())) syncTimerClock();
    } catch (_err) {
      syncTimerClock();
    }
  }
  renderAll();
  try {
    if (pendingLaunch) applyLaunchParams(pendingLaunch);
  } catch (_err) { /* ignore malformed launch params */ }
  try {
    initAppNavigation();
  } catch (_err) { /* keep app interactive if browser history API rejects */ }
}).catch((_err) => {
  try { renderAll(); } catch (_renderErr) { /* best-effort recovery */ }
});
