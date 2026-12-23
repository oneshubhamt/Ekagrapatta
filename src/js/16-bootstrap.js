/* =========================================================================
 * 9. BOOTSTRAP
 * ========================================================================= */
wireEvents();
const pendingLaunch = readLaunchParams();
renderAll();
initPwa();
startCalendarGuard();
storage.hydrate().then(async () => {
  checkMidnightRollover();
  if (!isTimerRunning() && isTimerIdle() && !isRecoveryMode()) {
    syncIdleTimerFromState(false);
    if (!(await restoreLiveTimerIfUnowned())) syncTimerClock();
  }
  renderAll();
  if (pendingLaunch) applyLaunchParams(pendingLaunch);
});
