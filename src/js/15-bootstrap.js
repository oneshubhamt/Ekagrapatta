/* =========================================================================
 * 9. BOOTSTRAP
 * ========================================================================= */
wireEvents();
const pendingLaunch = readLaunchParams();
renderAll();
initPwa();
startCalendarGuard();
storage.hydrate().then(async () => {
  if (!timer.running && isTimerIdle() && !timer.isRecoverySprint) {
    timer.selectedRestIdx = state.lastRestIdx;
    if (!(await restoreLiveTimerIfUnowned())) syncTimerClock();
  }
  renderAll();
  if (pendingLaunch) applyLaunchParams(pendingLaunch);
});
