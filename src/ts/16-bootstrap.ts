/* =========================================================================
 * 9. BOOTSTRAP
 * ========================================================================= */
import { initBootDevicePrefs } from './03a-store';
import { readDevicePrefs } from './05a-storage-idb';
import { storage } from './05c-storage-engine';
import { checkMidnightRollover, startCalendarGuard } from './06-runtime';
import { syncOrRestoreTimerAfterHydrate } from './07-timer';
import { readBootThemeHints, renderAll } from './12-render-shell';
import { applyLaunchParams, initAppNavigation, initPwa, readLaunchParams } from './14-platform';
import { wireEvents } from './15b-events-temporal';
import { wireAppHooks } from './15c-wire-hooks';

wireAppHooks();
initBootDevicePrefs(readDevicePrefs() ?? readBootThemeHints());
const pendingLaunch = readLaunchParams();
renderAll();
initPwa();
startCalendarGuard();
storage.hydrate().then(async () => {
  wireEvents();
  checkMidnightRollover();
  await syncOrRestoreTimerAfterHydrate();
  renderAll();
  try {
    if (pendingLaunch) applyLaunchParams(pendingLaunch);
  } catch (_err) { /* ignore malformed launch params */ }
  try {
    initAppNavigation();
  } catch (_err) { /* keep app interactive if browser history API rejects */ }
}).catch((_err) => {
  try { wireEvents(); } catch (_wireErr) { /* best-effort recovery */ }
  try { renderAll(); } catch (_renderErr) { /* best-effort recovery */ }
});
