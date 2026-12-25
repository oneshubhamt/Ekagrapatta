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
    if (!(await restoreLiveTimerIfUnowned())) syncTimerClock();
  }
  renderAll();
  if (pendingLaunch) applyLaunchParams(pendingLaunch);
  initAppNavigation();
});
