/* =========================================================================
 * 7. BOOTSTRAP
 * ========================================================================= */
wireEvents();
renderAll();
startCalendarGuard();
storage.hydrate().then(() => {
  timer.selectedRestIdx = state.lastRestIdx;
  if (!restoreLiveTimer() && isTimerIdle() && !timer.isRecoverySprint) syncTimerClock();
  renderAll();
});
