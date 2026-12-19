/* =========================================================================
 * 7. BOOTSTRAP
 * ========================================================================= */
wireEvents();
renderAll();
startCalendarGuard();
storage.hydrate().then(() => {
  if (!timer.running && isTimerIdle() && !timer.isRecoverySprint) {
    timer.selectedRestIdx = state.lastRestIdx;
    if (!restoreLiveTimer()) syncTimerClock();
  }
  renderAll();
});
