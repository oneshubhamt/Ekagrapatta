/* =========================================================================
 * 5D. SHELL, THEME SURFACE, DUAL-VOICE SYNC & ROOT RENDERER
 * ========================================================================= */
import {
  DESIGN_CRAFT_CLASSES,
  DESIGN_CRAFT_KEYS,
  getVoiceCopy
} from '../core/constants';
import { isOneOf } from '../core/utils';
import {
  byButton,
  byId,
  byIdOrNull,
  delData,
  el,
  getData,
  modalDom,
  setActiveTab,
  setData
} from '../core/dom';
import {
  getDesignCraft,
  getRailModules,
  sanitizeTextScale
} from '../core/schema';
import { state } from '../core/store';
import { storage } from '../storage/engine';
import {
  checkMidnightRollover,
  clearPendingMidnightInvalidate,
  clearViewDirty,
  isAppNavVtSuppressed,
  markViewDirty,
  setShellState,
  shellUi,
  syncAppNav
} from '../runtime/state';
import { syncTimerVoiceCopy } from '../timer/engine';
import {
  renderClockTick,
  renderDomainAndIntent,
  renderDurations,
  renderFloorAndStats,
  renderFocusMode,
  renderGoalStrip,
  renderGuardrails,
  renderLedger,
  renderRestView,
  renderSessionLog,
  renderStageChrome
} from './focus';
import { renderGoalManager } from './goal-manager';
import {
  isModalMounted,
  renderDataModal,
  renderManualLogModal,
  renderSettingsModal
} from './modals';
import { renderNotesDrawer } from './notes';
import { renderInsightsView } from './insights';
import { renderPlanView } from './plan-sheet';
import type {
  AppVoice,
  DevicePrefs,
  DomHtmlId,
  EagerDomButtonId,
  InvalidateScope,
  ReactiveModalSurfaceId,
  ReactiveSurfaceId,
  ReadonlyWorkspaceState,
  SliceChangeMeta,
  StoreRevName,
  ThemeName,
  VoiceCopy,
  WorkspaceViewId,
  WorkspaceViewsRegistry
} from '../types/index';

type VoiceBindingTarget = 'aria-label' | 'title' | 'placeholder';
type VoiceDomBinding = readonly [DomHtmlId, (vc: VoiceCopy) => string, VoiceBindingTarget?];
const recoveryDom = modalDom('recovery-modal');

let themeSwitchRafId: number | null = null;
export function readBootThemeHints(): Partial<DevicePrefs> {
  const rootEl = document.documentElement;
  return {
    theme: rootEl?.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
    grayscale: Boolean(rootEl?.classList?.contains('grayscale-mode')),
    textScale: sanitizeTextScale(rootEl?.getAttribute('data-text-scale') || 100)
  };
}

export function applyThemeSurface(theme: ThemeName, grayscale = false, textScale: number | null | undefined = 100): void {
  const dark = theme === 'dark';
  const gray = Boolean(grayscale);
  const scale = sanitizeTextScale(textScale);
  const rootEl = document.documentElement;
  const themeChanged = (rootEl.getAttribute('data-theme') === 'dark') !== dark || rootEl.classList.contains('grayscale-mode') !== gray;
  if (themeChanged) rootEl.classList.add('theme-switching');
  if (dark) rootEl.setAttribute('data-theme', 'dark');
  else rootEl.removeAttribute('data-theme');
  rootEl.classList.toggle('grayscale-mode', gray);
  if (scale !== 100) rootEl.setAttribute('data-text-scale', String(scale));
  else rootEl.removeAttribute('data-text-scale');
  if (themeChanged) {
    if (typeof rootEl.offsetHeight === 'number') void rootEl.offsetHeight;
    if (themeSwitchRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(themeSwitchRafId);
      themeSwitchRafId = null;
    }
    if (typeof requestAnimationFrame === 'function') {
      themeSwitchRafId = requestAnimationFrame(() => {
        themeSwitchRafId = null;
        rootEl.classList.remove('theme-switching');
      });
    } else {
      rootEl.classList.remove('theme-switching');
    }
  }
  byIdOrNull('meta-theme-color')?.setAttribute('content', dark ? '#131514' : '#F6F5F1');
  byIdOrNull('meta-apple-bar')?.setAttribute('content', dark ? 'black' : 'default');
}

let activeViewTransition = false;
function canUseViewTransition(): boolean {
  if (activeViewTransition || isAppNavVtSuppressed() || document.hidden || document.body.classList.contains('modal-open')) return false;
  if (typeof document.startViewTransition !== 'function') return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return true;
}

export function runViewTransition(
  updateFn: (withVt: boolean) => void,
  vtType = '',
  onSettled: (() => void) | null = null
): boolean {
  if (!canUseViewTransition()) {
    updateFn(false);
    if (typeof onSettled === 'function') onSettled();
    return false;
  }
  const rootEl = document.documentElement;
  if (vtType) setData(rootEl, 'vt', vtType);
  activeViewTransition = true;
  let vt: ViewTransition;
  try {
    vt = document.startViewTransition(() => { updateFn(true); });
  } catch (_err) {
    activeViewTransition = false;
    if (vtType && getData(rootEl, 'vt') === vtType) delData(rootEl, 'vt');
    updateFn(false);
    if (typeof onSettled === 'function') onSettled();
    return false;
  }
  const cleanup = (): void => {
    activeViewTransition = false;
    if (vtType && getData(rootEl, 'vt') === vtType) delData(rootEl, 'vt');
    if (typeof onSettled === 'function') onSettled();
  };
  Promise.resolve(vt?.ready).catch(() => {});
  Promise.resolve(vt?.updateCallbackDone).catch(() => {});
  Promise.resolve(vt?.finished).then(cleanup, cleanup);
  return true;
}

export function renderFocusWorkspace(): void {
  clearViewDirty('focus');
  renderGoalStrip();
  renderStageChrome();
  renderClockTick();
  renderDurations();
  renderRestView();
  renderDomainAndIntent();
  renderFloorAndStats();
  renderGuardrails();
  renderSessionLog();
  renderLedger();
}

export const WORKSPACE_VIEWS: WorkspaceViewsRegistry = {
  plan: {
    panelId: 'main-view-plan',
    tabId: 'nav-tab-plan',
    allowFocusMode: false,
    revDeps: ['days', 'goals', 'calendar', 'config', 'workspace'],
    render: renderPlanView
  },
  focus: {
    panelId: 'main-view-focus',
    tabId: 'nav-tab-focus',
    allowFocusMode: true,
    revDeps: ['days', 'goals', 'calendar', 'config', 'workspace', 'device'],
    render: renderFocusWorkspace
  },
  insights: {
    panelId: 'main-view-insights',
    tabId: 'nav-tab-insights',
    allowFocusMode: false,
    revDeps: ['days', 'goals', 'config', 'workspace', 'device'],
    render: renderInsightsView
  }
};

export const WORKSPACE_VIEW_IDS: readonly WorkspaceViewId[] = ['plan', 'focus', 'insights'];

export function syncWorkspaceDom(activeKey: WorkspaceViewId): void {
  for (const key of WORKSPACE_VIEW_IDS) {
    const cfg = WORKSPACE_VIEWS[key];
    const isAct = key === activeKey;
    const panel = byIdOrNull(cfg.panelId);
    if (panel) panel.hidden = !isAct;
    setActiveTab(cfg.tabId, isAct);
  }
}

export function setWorkspaceView(
  nextView: WorkspaceViewId,
  onAfterDom: (() => void) | null = null
): void {
  checkMidnightRollover();
  const v: WorkspaceViewId = isOneOf(WORKSPACE_VIEW_IDS, nextView) ? nextView : 'focus';
  const targetCfg = WORKSPACE_VIEWS[v];
  const changed = shellUi.activeView !== v;
  setShellState({ activeView: v, ...(!targetCfg.allowFocusMode && shellUi.focusMode ? { focusMode: false } : {}) });
  const applyDom = (): void => {
    if (v !== 'focus') {
      byId('focus-hero-canvas').classList.remove('is-morphing');
      byId('rest-clock-bar').classList.remove('is-morphing');
    }
    syncWorkspaceDom(v);
    renderFocusMode();
    if (shellUi.dirtyViews.has(v)) targetCfg.render();
    renderClockTick();
    if (typeof onAfterDom === 'function') onAfterDom();
  };
  if (changed) runViewTransition(applyDom, 'view');
  else applyDom();
  if (changed) syncAppNav('push');
}

function syncToggleBtn(id: EagerDomButtonId, active: boolean, label: string): void {
  const btn = byButton(id);
  btn.setAttribute('aria-pressed', String(active));
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.classList.toggle('is-on', active);
}

function getDesignCraftKey(s: ReadonlyWorkspaceState): string {
  const craft = getDesignCraft(s);
  return `${craft.atmosphere ? 1 : 0}${craft.veil ? 1 : 0}`;
}

function applyDesignCraft(s: ReadonlyWorkspaceState = state): void {
  const craft = getDesignCraft(s);
  const rootEl = document.documentElement;
  for (const k of DESIGN_CRAFT_KEYS) rootEl.classList.toggle(DESIGN_CRAFT_CLASSES[k], craft[k]);
  if (s === state) {
    lastRenderedCraftKey = getDesignCraftKey(s);
    lastRenderedCraftStateRef = s;
  }
}

export function renderHeaderControls(): void {
  const dark = state.device.theme === 'dark';
  applyThemeSurface(state.device.theme, state.device.grayscale, state.device.textScale);
  syncToggleBtn('btn-theme', dark, dark ? 'Theme: Night (switch to Day)' : 'Theme: Day (switch to Night)');
  byId('icon-theme-day').toggleAttribute('hidden', dark);
  byId('icon-theme-night').toggleAttribute('hidden', !dark);

  syncToggleBtn('btn-grayscale', state.device.grayscale, `Grayscale: ${state.device.grayscale ? 'On' : 'Off'}`);

  syncToggleBtn('btn-sound', state.device.chime, `Chime: ${state.device.chime ? 'On' : 'Off'}`);
  byId('icon-sound-on').toggleAttribute('hidden', !state.device.chime);
  byId('icon-sound-off').toggleAttribute('hidden', state.device.chime);
}

const VOICE_DOM_BINDINGS: readonly VoiceDomBinding[] = [
  ['rail-title', (vc) => vc.railTitle],
  ['btn-open-recovery', (vc) => vc.railRecoveryTitle, 'title'],
  ['lbl-recovery-full', (vc) => vc.railRecoveryFull],
  ['posture-sec-title', (vc) => vc.postureTitle],
  ['posture-sec-hint', (vc) => vc.postureHint],
  ['posture-seg-group', (vc) => vc.postureGroupAria, 'aria-label'],
  ['btn-posture-seated', (vc) => vc.postureSeatTitle, 'title'],
  ['btn-posture-standing', (vc) => vc.postureStandTitle, 'title'],
  ['lbl-posture-seated', (vc) => vc.postureSeatedLbl],
  ['lbl-posture-standing', (vc) => vc.postureStandingLbl],
  ['ml-posture-seated-lbl', (vc) => vc.postureSeatedLbl],
  ['ml-posture-standing-lbl', (vc) => vc.postureStandingLbl],
  ['floor-dock-title', (vc) => vc.floorTitle],
  ['cues-card-title', (vc) => vc.cuesTitle],
  ['cues-card-sub', (vc) => vc.cuesSub],
  ['sleep-card-title', (vc) => vc.sleepTitle],
  ['groggy-btn-title', (vc) => vc.drowsyBtn],
  ['groggy-rescue-head', (vc) => vc.drowsyHead],
  ['groggy-step-1', (vc) => vc.drowsySteps[0]],
  ['groggy-step-2', (vc) => vc.drowsySteps[1]],
  ['wins-card-title', (vc) => vc.winsTitle],
  ['wins-card-sub', (vc) => vc.winsSub],
  ['input-day-headline', (vc) => vc.headlinePlaceholder, 'placeholder'],
  ['ledger-card-title', (vc) => vc.ledgerTitle],
  ['ledger-flag-r-label', (vc) => vc.ledgerFlagR],
  ['ins-base-partial-label', (vc) => vc.insBaselinePartial],
  ['ins-qual-sub', (vc) => vc.insQualSub(getRailModules(state))],
  ['ins-goal-sub', (vc) => vc.insGoalSub],
  ['ins-dom-sub', (vc) => vc.insDomSub],
  ['ins-rhy-rec-label', (vc) => vc.insRhyRecLegend],
  ['ins-radar-title', (vc) => vc.insRadarTitle],
  ['ins-corr-title', (vc) => vc.insCorrTitle],
  ['ins-corr-sub', (vc) => vc.insCorrSub],
  ['recovery-modal-badge', (vc) => vc.recBadge],
  ['recovery-modal-title', (vc) => vc.recTitle],
  ['recovery-modal-desc', (vc) => vc.recDesc],
  ['recovery-box-kicker', (vc) => vc.recBoxKicker],
  ['rec-check-1', (vc) => vc.recChecks[0]],
  ['rec-check-2', (vc) => vc.recChecks[1]],
  ['rec-check-3', (vc) => vc.recChecks[2]],
  ['rec-intent-label', (vc) => vc.recIntentLabel],
  ['input-recovery-intent', (vc) => vc.recIntentPlaceholder, 'placeholder'],
  ['btn-launch-10m', (vc) => vc.recLaunch10],
  ['btn-launch-15m', (vc) => vc.recLaunch15]
];

export function applyVoiceCopy(scope: HTMLElement | null = null): void {
  const vc = getVoiceCopy(state.config.voice);
  for (const [id, pick, target] of VOICE_DOM_BINDINGS) {
    const node = byIdOrNull(id);
    if (!node) continue;
    if (scope && !scope.contains(node)) continue;
    const val = pick(vc);
    if (target === 'aria-label') node.setAttribute('aria-label', val);
    else if (target === 'title') node.title = val;
    else if (target === 'placeholder') {
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.placeholder = val;
      else node.setAttribute('placeholder', val);
    }
    else node.textContent = val;
  }
}

export function renderVoiceCopy(): void {
  const vc = getVoiceCopy(state.config.voice);
  lastRenderedVoice = state.config.voice;
  lastRenderedVoiceStateRef = state;
  syncTimerVoiceCopy();
  applyVoiceCopy(null);
  byId('groggy-label').textContent = byId('groggy-rescue').hidden ? `${vc.drowsyShow} ▾` : 'Hide ▴';
  const [s3a, s3b, s3c] = vc.drowsyStep3Parts;
  byId('groggy-step-3').replaceChildren(s3a, el('strong', null, s3b), s3c);
}

export function syncRecoveryModalReadOnly(): void {
  if (!isModalMounted('recovery-modal')) return;
  const readOnly = storage.getMode() === 'readonly';
  document.querySelectorAll<HTMLInputElement>('.recovery-check').forEach((cb) => { cb.disabled = readOnly; });
  recoveryDom.byInput('input-recovery-intent').readOnly = readOnly;
  recoveryDom.byButton('btn-launch-10m').disabled = readOnly;
  recoveryDom.byButton('btn-launch-15m').disabled = readOnly;
}

function renderOpenModals(): void {
  if (!byId('goal-manager-modal').hidden) renderGoalManager();
  if (!byId('settings-modal').hidden) renderSettingsModal();
  if (!byId('data-modal').hidden) renderDataModal();
  if (!byId('manual-log-modal').hidden) renderManualLogModal();
  if (!byId('recovery-modal').hidden) syncRecoveryModalReadOnly();
}

export function invalidateViews(scopes: InvalidateScope | readonly InvalidateScope[] = ['all']): void {
  const list = Array.isArray(scopes) ? scopes : [scopes];
  const set = new Set<InvalidateScope>(list);
  const all = set.has('all');
  if (all) clearPendingMidnightInvalidate();

  if (all || set.has('shell')) {
    renderVoiceCopy();
    applyDesignCraft();
    renderHeaderControls();
    renderFocusMode();
  }

  for (const viewKey of WORKSPACE_VIEW_IDS) {
    if (!all && !set.has(viewKey)) continue;
    if (shellUi.activeView === viewKey) {
      WORKSPACE_VIEWS[viewKey].render();
    } else {
      markViewDirty(viewKey);
    }
  }

  if (all || set.has('modals')) renderOpenModals();
  if (all || set.has('notes')) renderNotesDrawer();
}

export function markDependentViewsDirty(slices: readonly StoreRevName[]): void {
  if (!slices.length) return;
  for (const viewKey of WORKSPACE_VIEW_IDS) {
    if (shellUi.activeView === viewKey) continue;
    if (WORKSPACE_VIEWS[viewKey].revDeps.some((dep) => slices.includes(dep))) {
      markViewDirty(viewKey);
    }
  }
}

/* --- Store-Driven Coalesced Reactive Render Scheduler (A.1) --- */

interface ReactiveSurfaceConfig {
  readonly revDeps: readonly StoreRevName[];
  readonly isOpen: () => boolean;
  readonly render: () => void;
}

let lastRenderedVoice: AppVoice | null = null;
let lastRenderedVoiceStateRef: ReadonlyWorkspaceState | null = null;
let lastRenderedCraftKey: string | null = null;
let lastRenderedCraftStateRef: ReadonlyWorkspaceState | null = null;
let gmSyncInputsOnce = false;

export function requestGoalManagerInputSync(): void {
  gmSyncInputsOnce = true;
}

const REACTIVE_SURFACES: Record<ReactiveSurfaceId, ReactiveSurfaceConfig> = {
  voice: {
    revDeps: ['config'],
    isOpen: () => state.config.voice !== lastRenderedVoice || state !== lastRenderedVoiceStateRef,
    render: renderVoiceCopy
  },
  'design-craft': {
    revDeps: ['device'],
    isOpen: () => getDesignCraftKey(state) !== lastRenderedCraftKey || state !== lastRenderedCraftStateRef,
    render: () => {
      applyDesignCraft();
      renderFocusMode();
    }
  },
  header: {
    revDeps: ['device'],
    isOpen: () => true,
    render: renderHeaderControls
  },
  'goal-manager': {
    revDeps: ['goals', 'workspace', 'days', 'config', 'device'],
    isOpen: () => !byId('goal-manager-modal').hidden,
    render: () => {
      const syncInputs = gmSyncInputsOnce;
      gmSyncInputsOnce = false;
      renderGoalManager(syncInputs);
    }
  },
  'settings-modal': {
    revDeps: ['config', 'device'],
    isOpen: () => !byId('settings-modal').hidden,
    render: renderSettingsModal
  },
  'manual-log-modal': {
    revDeps: ['goals', 'workspace', 'config', 'device'],
    isOpen: () => !byId('manual-log-modal').hidden,
    render: renderManualLogModal
  },
  'data-modal': {
    revDeps: ['days', 'goals', 'calendar', 'config', 'workspace', 'local'],
    isOpen: () => !byId('data-modal').hidden,
    render: renderDataModal
  },
  'recovery-modal': {
    revDeps: ['config'],
    isOpen: () => !byId('recovery-modal').hidden,
    render: syncRecoveryModalReadOnly
  },
  'notes-drawer': {
    revDeps: ['goals', 'workspace', 'config'],
    isOpen: () => !byId('notes-drawer').hidden,
    render: () => renderNotesDrawer(true)
  }
};

const SHELL_CHROME_SURFACE_IDS: readonly ReactiveSurfaceId[] = [
  'voice',
  'design-craft',
  'header'
];
const OVERLAY_SURFACE_IDS: readonly ReactiveSurfaceId[] = [
  'goal-manager',
  'settings-modal',
  'manual-log-modal',
  'data-modal',
  'recovery-modal',
  'notes-drawer'
];
const REACTIVE_SURFACE_IDS: readonly ReactiveSurfaceId[] = [
  ...SHELL_CHROME_SURFACE_IDS,
  ...OVERLAY_SURFACE_IDS
];

let reactiveBatchDepth = 0;
const pendingReactiveViews = new Set<WorkspaceViewId>();
const pendingReactiveSurfaces = new Set<ReactiveSurfaceId>();

export function resetReactiveScheduler(): void {
  if (themeSwitchRafId !== null) {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(themeSwitchRafId);
    themeSwitchRafId = null;
    document.documentElement?.classList?.remove('theme-switching');
  }
  reactiveBatchDepth = 0;
  lastRenderedVoice = null;
  lastRenderedVoiceStateRef = null;
  lastRenderedCraftKey = null;
  lastRenderedCraftStateRef = null;
  gmSyncInputsOnce = false;
  pendingReactiveViews.clear();
  pendingReactiveSurfaces.clear();
}

function flushScheduledRenders(): void {
  if (pendingReactiveViews.size === 0 && pendingReactiveSurfaces.size === 0) {
    gmSyncInputsOnce = false;
    return;
  }
  const views = Array.from(pendingReactiveViews);
  const surfaces = new Set<ReactiveSurfaceId>(pendingReactiveSurfaces);
  pendingReactiveViews.clear();
  pendingReactiveSurfaces.clear();

  for (const surfaceId of SHELL_CHROME_SURFACE_IDS) {
    if (!surfaces.has(surfaceId)) continue;
    const cfg = REACTIVE_SURFACES[surfaceId];
    if (cfg.isOpen()) cfg.render();
  }
  for (const viewKey of views) {
    if (shellUi.activeView === viewKey) WORKSPACE_VIEWS[viewKey].render();
    else markViewDirty(viewKey);
  }
  for (const surfaceId of OVERLAY_SURFACE_IDS) {
    if (!surfaces.has(surfaceId)) continue;
    const cfg = REACTIVE_SURFACES[surfaceId];
    if (cfg.isOpen()) cfg.render();
  }
  gmSyncInputsOnce = false;
}

function triggerReactiveFlush(): void {
  if (reactiveBatchDepth > 0) return;
  if (pendingReactiveViews.size === 0 && pendingReactiveSurfaces.size === 0) {
    gmSyncInputsOnce = false;
    return;
  }
  flushScheduledRenders();
}

export function batchUiUpdates<T>(fn: () => T): T {
  reactiveBatchDepth += 1;
  try {
    return fn();
  } finally {
    reactiveBatchDepth -= 1;
    if (reactiveBatchDepth === 0) triggerReactiveFlush();
  }
}

export function scheduleReactiveSurface(
  surfaceId: ReactiveModalSurfaceId,
  syncInputs = false
): void {
  const cfg = REACTIVE_SURFACES[surfaceId];
  if (!cfg.isOpen()) return;
  if (surfaceId === 'goal-manager' && syncInputs) gmSyncInputsOnce = true;
  pendingReactiveSurfaces.add(surfaceId);
  triggerReactiveFlush();
}

export function scheduleReactiveRender(
  slices: readonly StoreRevName[],
  opts?: SliceChangeMeta
): void {
  if (!slices.length) return;
  if (opts?.affectsViews !== false) {
    markDependentViewsDirty(slices);
    const active = shellUi.activeView;
    if (!opts?.skipActiveViewRender && WORKSPACE_VIEWS[active].revDeps.some((dep) => slices.includes(dep))) {
      pendingReactiveViews.add(active);
    }
  }
  for (const surfaceId of REACTIVE_SURFACE_IDS) {
    const cfg = REACTIVE_SURFACES[surfaceId];
    if (cfg.revDeps.some((dep) => slices.includes(dep)) && cfg.isOpen()) {
      pendingReactiveSurfaces.add(surfaceId);
    }
  }
  triggerReactiveFlush();
}

export function renderActiveViewIf(views: readonly WorkspaceViewId[]): void {
  if (views.includes(shellUi.activeView)) WORKSPACE_VIEWS[shellUi.activeView].render();
}

export function syncFocusIfActive(renderFn?: (() => void) | null): void {
  if (shellUi.activeView === 'focus') renderFn?.();
  else invalidateViews(['focus']);
}

export function renderAll(): void {
  invalidateViews(['all']);
}

let toastTimerId: ReturnType<typeof setTimeout> | null = null;
export function clearToastTimer(hide = false): void {
  if (toastTimerId !== null) {
    clearTimeout(toastTimerId);
    toastTimerId = null;
  }
  if (hide) {
    const t = byIdOrNull('toast');
    if (t) t.hidden = true;
  }
}

export function showToastImpl(msg: string): void {
  clearToastTimer(false);
  const t = byId('toast');
  t.textContent = msg;
  t.hidden = false;
  toastTimerId = setTimeout(() => {
    toastTimerId = null;
    t.hidden = true;
  }, 3200);
}

export function renderStorageStatus(label: string, warn: boolean): void {
  const isWarn = Boolean(warn);
  const pill = byIdOrNull('storage-pill');
  const txt = byIdOrNull('storage-status-text');
  const dataTxt = byIdOrNull('data-storage-status');
  const dataRow = byIdOrNull('data-status-row');
  if (txt) txt.textContent = label;
  if (dataTxt) dataTxt.textContent = label;
  if (dataRow) dataRow.classList.toggle('is-warn', isWarn);
  if (pill) {
    pill.hidden = !isWarn;
    pill.classList.toggle('is-warn', isWarn);
  }
}
