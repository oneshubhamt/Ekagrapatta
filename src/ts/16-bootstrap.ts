/* =========================================================================
 * 9. BOOTSTRAP
 * ========================================================================= */
import { sanitizeDevicePrefs } from './03-schema';
import { state } from './03a-store';
import { readDevicePrefs } from './05a-storage-idb';
import { storage } from './05c-storage-engine';
import { checkMidnightRollover, startCalendarGuard } from './06-runtime';
import {
  isRecoveryMode, isTimerIdle, isTimerRunning,
  restoreLiveTimerIfUnowned, syncIdleTimerFromState, syncTimerClock
} from './07-timer';
import { renderAll } from './12-render-shell';
import { applyLaunchParams, initAppNavigation, initPwa, readLaunchParams } from './14-platform';
import { wireEvents } from './15b-events-temporal';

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
