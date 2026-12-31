/* =========================================================================
 * 9. BOOTSTRAP
 * ========================================================================= */
import { initBootDevicePrefs } from './core/store';
import { recordDiagnostic } from './storage/diagnostics';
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
wireEvents();
initPwa();
startCalendarGuard();
storage.hydrate().then(async () => {
  checkMidnightRollover();
  await syncOrRestoreTimerAfterHydrate();
  renderAll();
  try {
    if (pendingLaunch) applyLaunchParams(pendingLaunch);
  } catch (err) {
    recordDiagnostic('platform', 'boot-launch-params', err);
  }
  try {
    initAppNavigation();
  } catch (err) {
    recordDiagnostic('platform', 'boot-navigation-init', err);
  }
}).catch((err) => {
  recordDiagnostic('platform', 'boot-hydrate-rejected', err);
  try {
    renderAll();
  } catch (renderErr) {
    recordDiagnostic('platform', 'boot-recovery-render', renderErr);
  }
});
