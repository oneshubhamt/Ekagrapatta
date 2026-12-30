/* =========================================================================
 * 5D. SHELL, THEME SURFACE, DUAL-VOICE SYNC & ROOT RENDERER
 * ========================================================================= */
import {
  DESIGN_CRAFT_CLASSES,
  DESIGN_CRAFT_KEYS,
  getVoiceCopy
} from './01-constants';
import { isOneOf } from './02a-utils-pure';
import {
  byButton,
  byId,
  byIdOrNull,
  byInput,
  el,
  setActiveTab
} from './02b-dom';
import {
  getDesignCraft,
  getRailModules,
  sanitizeTextScale
} from './03-schema';
import { state } from './03a-store';
import { storage } from './05c-storage-engine';
import {
  clearViewDirty,
  checkMidnightRollover,
  clearPendingMidnightInvalidate,
  isAppNavVtSuppressed,
  shellUi,
  syncAppNav
} from './06-runtime';
import { syncTimerVoiceCopy } from './07-timer';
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
} from './08b-render-focus';
import { renderGoalManager } from './09a-render-goal-manager';
import {
  renderDataModal,
  renderManualLogModal,
  renderSettingsModal
} from './09b-render-modals';
import { renderNotesDrawer } from './10-render-notes';
import { renderInsightsView } from './11b-render-insights';
import { renderPlanView } from './11d-render-plan-sheet';
import type {
  DevicePrefs,
  InvalidateScope,
  ReadonlyWorkspaceState,
  ThemeName,
  VoiceCopy,
  WorkspaceViewId,
  WorkspaceViewsRegistry
} from './types/index';

type VoiceBindingTarget = 'aria-label' | 'title' | 'placeholder';
type VoiceDomBinding = readonly [string, (vc: VoiceCopy) => string, VoiceBindingTarget?];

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
  if (vtType) rootEl.dataset['vt'] = vtType;
  activeViewTransition = true;
  let vt: ViewTransition;
  try {
    vt = document.startViewTransition(() => { updateFn(true); });
  } catch (_err) {
    activeViewTransition = false;
    if (vtType && rootEl.dataset['vt'] === vtType) delete rootEl.dataset['vt'];
    updateFn(false);
    if (typeof onSettled === 'function') onSettled();
    return false;
  }
  const cleanup = (): void => {
    activeViewTransition = false;
    if (vtType && rootEl.dataset['vt'] === vtType) delete rootEl.dataset['vt'];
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
    render: renderPlanView
  },
  focus: {
    panelId: 'main-view-focus',
    tabId: 'nav-tab-focus',
    allowFocusMode: true,
    render: renderFocusWorkspace
  },
  insights: {
    panelId: 'main-view-insights',
    tabId: 'nav-tab-insights',
    allowFocusMode: false,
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
  shellUi.activeView = v;
  if (!targetCfg.allowFocusMode && shellUi.focusMode) shellUi.focusMode = false;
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

function syncToggleBtn(id: string, active: boolean, label: string): void {
  const btn = byId(id);
  btn.setAttribute('aria-pressed', String(active));
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.classList.toggle('is-on', active);
}

export function applyDesignCraft(s: ReadonlyWorkspaceState = state): void {
  const craft = getDesignCraft(s);
  const rootEl = document.documentElement;
  for (const k of DESIGN_CRAFT_KEYS) rootEl.classList.toggle(DESIGN_CRAFT_CLASSES[k], craft[k]);
}

export function renderHeaderControls(): void {
  const dark = state.device.theme === 'dark';
  applyThemeSurface(state.device.theme, state.device.grayscale, state.device.textScale);
  syncToggleBtn('btn-theme', dark, dark ? 'Theme: Night (switch to Day)' : 'Theme: Day (switch to Night)');
  byId('icon-theme-day').hidden = dark;
  byId('icon-theme-night').hidden = !dark;

  syncToggleBtn('btn-grayscale', state.device.grayscale, `Grayscale: ${state.device.grayscale ? 'On' : 'Off'}`);

  syncToggleBtn('btn-sound', state.device.chime, `Chime: ${state.device.chime ? 'On' : 'Off'}`);
  byId('icon-sound-on').hidden = !state.device.chime;
  byId('icon-sound-off').hidden = state.device.chime;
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

export function renderVoiceCopy(): void {
  const vc = getVoiceCopy(state.config.voice);
  syncTimerVoiceCopy();
  for (const [id, pick, target] of VOICE_DOM_BINDINGS) {
    const node = byId(id);
    const val = pick(vc);
    if (target === 'aria-label') node.setAttribute('aria-label', val);
    else if (target === 'title') node.title = val;
    else if (target === 'placeholder') {
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.placeholder = val;
      else node.setAttribute('placeholder', val);
    }
    else node.textContent = val;
  }
  byId('groggy-label').textContent = byId('groggy-rescue').hidden ? `${vc.drowsyShow} ▾` : 'Hide ▴';
  const [s3a, s3b, s3c] = vc.drowsyStep3Parts;
  byId('groggy-step-3').replaceChildren(s3a, el('strong', null, s3b), s3c);
}

export function syncRecoveryModalReadOnly(): void {
  const readOnly = storage.getMode() === 'readonly';
  document.querySelectorAll<HTMLInputElement>('.recovery-check').forEach((cb) => { cb.disabled = readOnly; });
  byInput('input-recovery-intent').readOnly = readOnly;
  byButton('btn-launch-10m').disabled = readOnly;
  byButton('btn-launch-15m').disabled = readOnly;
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
      shellUi.dirtyViews.add(viewKey);
    }
  }

  if (all || set.has('modals')) renderOpenModals();
  if (all || set.has('notes')) renderNotesDrawer();
}

export function syncFocusIfActive(renderFn?: (() => void) | null): void {
  if (shellUi.activeView === 'focus') renderFn?.();
  else invalidateViews(['focus']);
}

export function renderAll(): void {
  invalidateViews(['all']);
}

let toastTimerId: ReturnType<typeof setTimeout> | null = null;
export function showToastImpl(msg: string): void {
  const t = byId('toast');
  t.textContent = msg;
  t.hidden = false;
  if (toastTimerId !== null) clearTimeout(toastTimerId);
  toastTimerId = setTimeout(() => { t.hidden = true; }, 3200);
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
