/* =========================================================================
 * 9. BOOTSTRAP
 * ========================================================================= */
import { initBootDevicePrefs } from './core/store';
import { readDevicePrefs } from './storage/idb';
import { storage } from './storage/engine';
import { checkMidnightRollover, startCalendarGuard } from './runtime/state';
import { bindAppRuntime, createAppRuntime } from './runtime/container';
import { syncOrRestoreTimerAfterHydrate } from './timer/engine';
import { readBootThemeHints, renderAll } from './views/shell';
import { applyLaunchParams, initAppNavigation, initPwa, readLaunchParams } from './platform/pwa';
import { wireEvents } from './events/temporal';
import { wireAppHooks } from './events/wire-hooks';

wireAppHooks();
bindAppRuntime(createAppRuntime(storage.getScope()));
const bootThemeHints = readBootThemeHints();
const storedBootDevicePrefs = readDevicePrefs();
initBootDevicePrefs(storedBootDevicePrefs ? { ...bootThemeHints, ...storedBootDevicePrefs } : bootThemeHints);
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
