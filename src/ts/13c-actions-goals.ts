/* =========================================================================
 * 6C. GOAL / TRACK & DOMAIN LIFECYCLE ACTIONS
 * ========================================================================= */
import {
  GOAL_ACCENT_TOKENS, MAX_ACTIVE_TRACKS, MAX_CYCLES_PER_TRACK,
  MAX_DOMAINS_PER_GOAL, MAX_GOALS, MAX_PHASES_PER_GOAL
} from './01-constants';
import { clampInt, formatDateNice, isOneOf, isValidIsoDate, makeId, typedValues } from './02a-utils-pure';
import { byId, byIdOrNull, byInput, byTextArea } from './02b-dom';
import { defaultAccentForKind, isGoalTerminal, sanitizeGoals } from './03-schema';
import { findDomainById, findGoalById, state } from './03a-store';
import {
  computeCycleStats, computeGoalCompletionStats, domainNoteKey,
  findLastTouchedDomainForGoal, getActiveCompanionTracks, getActiveDomains,
  getActiveGoal, goalNoteKey
} from './03c-selectors';
import { noteRepo, storage } from './05c-storage-engine';
import { focusUi, getActiveDateKey, gm, notesUi, planUi, resetGmSubpanels, shellUi, showToast, syncAppNav } from './06-runtime';
import {
  clearStagedPlannedBlock, detachActiveBlockIfGoalMismatch, isTimerRunning,
  syncActiveFocusContext, writeLiveTimer
} from './07-timer';
import { renderDaylineComposer, renderDaylinePulse } from './08a-dayline';
import {
  renderClockTick, renderDomainAndIntent, renderGoalStrip, renderGuardrails,
  renderRestView, renderSessionLog, renderStageChrome
} from './08b-render-focus';
import { renderGoalManager } from './09a-render-goal-manager';
import { renderNotesDrawer } from './10-render-notes';
import { invalidateViews, setWorkspaceView, syncFocusIfActive } from './12-render-shell';
import { ensureWritable, flushPendingDayHeadline, openModal, openNotesDrawer } from './13a-actions-focus';
import type {
  AccentToken,
  CycleId,
  DomainId,
  DomainRecord,
  FinalizedBlockAgg,
  GmUi,
  GoalId,
  GoalKind,
  GoalPhase,
  GoalRecord,
  InvalidateScope,
  IsoDateKey,
  PattaSnapshot,
  PhaseId,
  Posture,
  ReadonlyGoalRecord,
  ReadonlyTrackCycle,
  ReadonlyTrackItem,
  ScopedDraft,
  TrackCycle
} from './types/index';

export const getSelectedGoal = (): ReadonlyGoalRecord | null =>
  (gm.selectedGoalId ? findGoalById(gm.selectedGoalId) : null) || getActiveGoal();

function ensureFullHistoryReady(msg?: string): boolean {
  if (storage.getMode() !== 'idb' || storage.isAllDaysHydrated()) return true;
  void storage.ensureAllDaysHydrated();
  showToast(msg || 'Loading full history — try again in a moment.');
  return false;
}

export function openGoalManager(focusAddDomain = false, initialGoalId: GoalId | null = null): void {
  gm.viewMode = 'manage';
  gm.creating = false;
  gm.selectedGoalId = (initialGoalId && findGoalById(initialGoalId)) ? initialGoalId : getActiveGoal().id;
  gm.renamingDomainId = null;
  gm.confirmDeleteId = null;
  resetGmSubpanels();
  byInput('gm-add-domain-input').value = '';
  if (storage.getMode() === 'idb' && !storage.isAllDaysHydrated()) void storage.ensureAllDaysHydrated();
  openModal('goal-manager-modal', focusAddDomain ? '#gm-add-domain-input' : '#gm-edit-name', renderGoalManager);
}

export function setGoalManagerView(nextMode: GmUi['viewMode']): boolean {
  const clean: GmUi['viewMode'] = nextMode === 'archive' ? 'archive' : 'manage';
  if (gm.viewMode === clean) return false;
  gm.viewMode = clean;
  if (clean === 'archive') {
    gm.creating = false;
    gm.renamingDomainId = null;
    resetGmSubpanels();
  }
  renderGoalManager(true);
  syncAppNav(clean === 'archive' ? 'push' : 'pop-if-match');
  return true;
}

export function openGoalFromArchivePlate(plateGoalId: GoalId): void {
  const wasArchive = gm.viewMode === 'archive';
  gm.viewMode = 'manage';
  gm.selectedGoalId = plateGoalId;
  resetGmSubpanels();
  renderGoalManager(true);
  if (wasArchive) syncAppNav('pop-if-match');
}

export function selectGoalInManager(goalId: GoalId): void {
  gm.creating = false;
  gm.selectedGoalId = goalId;
  gm.renamingDomainId = null;
  gm.confirmDeleteId = null;
  resetGmSubpanels();
  renderGoalManager(true);
}

export function startNewGoalInManager(): void {
  if (state.goals.length >= MAX_GOALS) { showToast(`Limit of ${MAX_GOALS} Goals/Tracks reached.`); return; }
  gm.creating = true;
  gm.newKind = 'goal';
  gm.confirmDeleteId = null;
  gm.renamingDomainId = null;
  resetGmSubpanels();
  byInput('gm-new-name').value = '';
  byInput('gm-new-date').value = '';
  byInput('gm-new-domain').value = '';
  byInput('gm-new-tentative').value = '';
  renderGoalManager();
  byId('gm-new-name').focus();
}

export function setNewGoalKindInManager(kind: GoalKind): void {
  gm.newKind = kind;
  renderGoalManager();
}

export function cancelNewGoalInManager(): void {
  gm.creating = false;
  renderGoalManager();
}

export function startDomainRename(domainId: DomainId): void {
  gm.renamingDomainId = domainId;
  renderGoalManager(false);
  byId('gm-domain-list').querySelector<HTMLElement>(`[data-gm-rename-input="${gm.renamingDomainId}"]`)?.focus();
}

export function cancelDomainRename(domainId: DomainId): void {
  gm.renamingDomainId = null;
  renderGoalManager(false);
  focusDomainRenameBtn(domainId);
}

export function setSelectedGoalAccent(token: AccentToken): boolean {
  if (!ensureWritable() || !isOneOf(GOAL_ACCENT_TOKENS, token)) return false;
  const g = getSelectedGoal();
  if (!g || g.accentToken === token) return false;
  const goalId = g.id;
  if (!storage.mutateGoal(goalId, (tgt) => {
    tgt.accentToken = token;
    tgt.updatedAt = Date.now();
  }, { immediate: true })) return false;
  renderGoalManager(false);
  syncFocusIfActive(() => { renderGoalStrip(); renderStageChrome(); renderSessionLog(); });
  invalidateViews(['plan', 'insights']);
  return true;
}

export function openGoalLastDomainNote(goalId: GoalId): boolean {
  const g = findGoalById(goalId);
  if (!g) return false;
  if (storage.getMode() === 'idb' && !storage.isAllDaysHydrated()) void storage.ensureAllDaysHydrated();
  const lastDom = findLastTouchedDomainForGoal(state, g);
  if (!lastDom) { showToast('No domain note available for this item.'); return false; }
  openNotesDrawer('domain', null, lastDom.id);
  return true;
}

export function resumeGoalFromPlan(goalId: GoalId): boolean {
  if (!ensureWritable()) return false;
  const g = findGoalById(goalId);
  if (!g || isGoalTerminal(g)) return false;
  if (!activateGoal(g.id, true)) return false;
  flushPendingDayHeadline(true);
  setWorkspaceView('focus');
  showToast(`Resumed "${g.name}".`);
  return true;
}

function syncActiveDomainPosture(draft: ScopedDraft<'workspace' | 'local'>, goal: ReadonlyGoalRecord): void {
  if (goal.id !== draft.workspace.activeGoalContextId) return;
  const open = getActiveDomains(goal);
  const firstOpen = open[0];
  if (!open.some((d) => d.id === draft.workspace.activeDomainId) && firstOpen) {
    draft.workspace.activeDomainId = firstOpen.id;
    draft.local.posture = firstOpen.defaultPosture;
  }
}

export function addDomainToSelectedGoal(): void {
  if (!ensureWritable()) return;
  const inp = byInput('gm-add-domain-input');
  const name = inp.value.trim().slice(0, 40);
  if (!name) {
    showToast('Enter a Focus Domain name.');
    inp.focus();
    return;
  }
  const g = getSelectedGoal();
  if (!g) return;
  if (g.domains.length >= MAX_DOMAINS_PER_GOAL) {
    showToast(`Limit of ${MAX_DOMAINS_PER_GOAL} domains per Goal/Track reached.`);
    return;
  }
  if (g.domains.some((d) => !d.archived && d.name.toLowerCase() === name.toLowerCase())) {
    showToast('That Focus Domain already exists here.');
    return;
  }
  const newDom: DomainRecord = { id: makeId('dom'), name, defaultPosture: gm.addDomainPosture, archived: false };
  const goalId = g.id;
  storage.mutateGoal(goalId, (tgt) => {
    tgt.domains.push(newDom);
    tgt.updatedAt = Date.now();
  }, { immediate: true });
  inp.value = '';
  renderGoalManager(false);
  syncFocusIfActive(renderDomainAndIntent);
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  showToast(`Added domain "${name}".`);
}

function focusDomainRenameBtn(domainId: DomainId): void {
  byId('gm-domain-list').querySelector<HTMLElement>(`[data-gm-start-rename="${domainId}"]`)?.focus();
}

export function saveDomainRename(domainId: DomainId): void {
  if (!ensureWritable()) {
    gm.renamingDomainId = null;
    renderGoalManager(false);
    focusDomainRenameBtn(domainId);
    return;
  }
  const g = getSelectedGoal();
  const inp = byId('gm-domain-list').querySelector<HTMLInputElement>(`[data-gm-rename-input="${domainId}"]`);
  const nextName = inp ? inp.value.trim().slice(0, 40) : '';
  if (!g || !nextName) {
    if (g && !nextName) showToast('Domain name cannot be empty — rename cancelled.');
    gm.renamingDomainId = null;
    renderGoalManager(false);
    focusDomainRenameBtn(domainId);
    return;
  }
  if (g.domains.some((d) => !d.archived && d.id !== domainId && d.name.toLowerCase() === nextName.toLowerCase())) {
    showToast('Another active Focus Domain already has that name.');
    inp?.focus();
    return;
  }
  const goalId = g.id;
  const curDom = g.domains.find((d) => d.id === domainId);
  if (curDom && curDom.name !== nextName) {
    storage.mutateGoal(goalId, (tgtGoal) => {
      const tgt = tgtGoal.domains.find((d) => d.id === domainId);
      if (tgt) { tgt.name = nextName; tgtGoal.updatedAt = Date.now(); }
    }, { immediate: true });
  }
  if (goalId === state.workspace.activeGoalContextId && domainId === state.workspace.activeDomainId) syncActiveFocusContext();
  gm.renamingDomainId = null;
  renderGoalManager(false);
  syncFocusIfActive(() => {
    renderDomainAndIntent();
    renderStageChrome();
    renderRestView();
    renderSessionLog();
  });
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  focusDomainRenameBtn(domainId);
}

export function createGoalFromModal(): boolean {
  if (!ensureWritable()) return false;
  if (state.goals.length >= MAX_GOALS) { showToast(`Limit of ${MAX_GOALS} Goals/Tracks reached.`); return false; }
  const name = byInput('gm-new-name').value.trim().slice(0, 48);
  if (!name) {
    showToast('Enter a Goal or Track name.');
    byId('gm-new-name').focus();
    return false;
  }
  const rawDate = byInput('gm-new-date').value;
  const targetDate: IsoDateKey | null = isValidIsoDate(rawDate) ? rawDate : null;
  const firstDomName = byInput('gm-new-domain').value.trim().slice(0, 40) || 'Core Focus';
  const tentative = byInput('gm-new-tentative').value.trim().slice(0, 40);

  const now = Date.now();
  const nextOrder = state.goals.reduce((m, item) => Math.max(m, Number.isInteger(item.sortOrder) ? item.sortOrder : -1), -1) + 1;
  const base = {
    id: makeId(gm.newKind), name, accentToken: defaultAccentForKind(gm.newKind),
    status: 'planned' as const, sortOrder: nextOrder, createdAt: now,
    startDate: null, targetDate, tentative, pauseState: null, closedAt: null, updatedAt: now,
    domains: [{ id: makeId('dom'), name: firstDomName, defaultPosture: 'seated' as const, archived: false }],
    pattaSnapshot: null
  };
  const created: GoalRecord = gm.newKind === 'track'
    ? { ...base, kind: 'track', phases: [], cycles: [] }
    : { ...base, kind: 'goal', phases: [], cycles: [] };
  if (!storage.mutateGoals((draft) => { draft.goals.push(created); }, { goalId: created.id, immediate: true })) return false;
  gm.creating = false;
  gm.selectedGoalId = created.id;
  renderGoalManager();
  syncFocusIfActive(renderGoalStrip);
  invalidateViews(['plan']);
  showToast(`Created ${gm.newKind === 'track' ? 'Track' : 'Goal'} "${name}" (Planned).`);
  return true;
}

function confirmKindSwitchLoss(goal: ReadonlyGoalRecord | null, nextKind: GoalKind): boolean {
  if (!goal || goal.kind === nextKind) return true;
  if (typeof window.confirm !== 'function') return true;
  if (goal.kind === 'goal' && nextKind === 'track' && (goal.phases?.length || 0) > 0) {
    const n = goal.phases.length;
    return window.confirm(`Switch "${goal.name}" to a Track?\n\nThis clears its ${n} Goal ${n === 1 ? 'phase' : 'phases'}. Your logged focus sessions stay intact.`);
  }
  if (goal.kind === 'track' && nextKind === 'goal' && (goal.cycles?.length || 0) > 0) {
    const n = goal.cycles.length;
    return window.confirm(`Switch "${goal.name}" to a Goal?\n\nThis clears its ${n} Track ${n === 1 ? 'cycle' : 'cycles'} (including any archived cycle snapshots). Your logged focus sessions stay intact.`);
  }
  return true;
}

export function setSelectedGoalKind(kind: GoalKind): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.kind === kind) return false;
  if (isGoalTerminal(g)) { showToast('Restore this item before changing between Goal and Track.'); return false; }
  if (!confirmKindSwitchLoss(g, kind)) return false;
  const goalId = g.id;
  const changedIds: GoalId[] = [goalId];
  if (!storage.mutateGoals((draft) => {
    const tgt = findGoalById(goalId, draft);
    if (!tgt) return;
    const now = Date.now();
    const prevStatus = new Map<GoalId, string>(draft.goals.map((item) => [item.id, `${item.kind}:${item.status}`]));
    const prevContextId = draft.workspace.activeGoalContextId;
    const rawNext = draft.goals.map((item) => (item.id === goalId ? { ...item, kind, updatedAt: now } : item));
    const norm = sanitizeGoals(rawNext, draft.workspace.activeGoalContextId);
    draft.goals = norm.goals;
    draft.workspace.activeGoalContextId = norm.activeGoalContextId;
    if (draft.workspace.activeGoalContextId && draft.workspace.activeGoalContextId !== prevContextId) {
      const nextCtxGoal = findGoalById(draft.workspace.activeGoalContextId, draft);
      if (nextCtxGoal) syncActiveDomainPosture(draft, nextCtxGoal);
    }
    for (const item of draft.goals) {
      if (prevStatus.get(item.id) !== `${item.kind}:${item.status}`) {
        item.updatedAt = now;
        if (!changedIds.includes(item.id)) changedIds.push(item.id);
      }
    }
  }, { workspace: true, local: true, goalIds: changedIds, immediate: true })) return false;
  resetGmSubpanels();
  renderAfterGoalLifecycleChange(true, true);
  return true;
}

export function saveSelectedGoalDetails(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g) return false;
  const goalId = g.id;
  const name = byInput('gm-edit-name').value.trim().slice(0, 48);
  if (!name) {
    showToast('Name cannot be empty.');
    byId('gm-edit-name').focus();
    return false;
  }
  const rawStart = byInput('gm-edit-start-date').value;
  const startDate: IsoDateKey | null = isValidIsoDate(rawStart) ? rawStart : null;
  const rawDate = byInput('gm-edit-date').value;
  const rawTarget: IsoDateKey | null = isValidIsoDate(rawDate) ? rawDate : null;
  const targetDate: IsoDateKey | null = (startDate && rawTarget && rawTarget < startDate) ? startDate : rawTarget;
  const tentative = byInput('gm-edit-tentative').value.trim().slice(0, 40);
  if (g.name === name && g.startDate === startDate && g.targetDate === targetDate && g.tentative === tentative) {
    showToast('Saved details.');
    return true;
  }
  if (!storage.mutateGoal(goalId, (tgt) => {
    tgt.name = name;
    tgt.startDate = startDate;
    tgt.targetDate = targetDate;
    tgt.tentative = tentative;
    tgt.updatedAt = Date.now();
  }, { immediate: true })) return false;
  renderGoalManager();
  syncFocusIfActive(() => { renderGoalStrip(); renderStageChrome(); renderSessionLog(); });
  invalidateViews(['plan', 'insights']);
  showToast('Saved details.');
  return true;
}

export function archiveSelectedGoal(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.id === state.workspace.activeGoalContextId || isGoalTerminal(g)) return false;
  const goalId = g.id;
  gm.confirmDeleteId = null;
  resetGmSubpanels();
  if (!storage.mutateGoal(goalId, (tgt, read) => {
    if (tgt.id !== read.workspace.activeGoalContextId && !isGoalTerminal(tgt)) {
      const now = Date.now();
      tgt.status = 'retired';
      tgt.pauseState = null;
      tgt.closedAt = now;
      tgt.updatedAt = now;
    }
  }, { immediate: true })) return false;
  refreshGoalUi(['plan', 'insights']);
  showToast(`Retired "${g.name}".`);
  return true;
}

function confirmClearCompletedSnapshot(goal: ReadonlyGoalRecord | null): boolean {
  if (!goal || goal.status !== 'completed' || !goal.pattaSnapshot) return true;
  if (typeof window.confirm !== 'function') return true;
  return window.confirm(`Re-open "${goal.name}"?\n\nThis clears its frozen Completion Summary Plate and closing reflection. Your logged focus sessions remain intact.`);
}

export function restoreSelectedGoal(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || !isGoalTerminal(g) || !confirmClearCompletedSnapshot(g)) return false;
  const goalId = g.id;
  gm.confirmDeleteId = null;
  if (!storage.mutateGoal(goalId, (tgt) => {
    if (isGoalTerminal(tgt)) {
      tgt.status = 'paused';
      tgt.closedAt = null;
      tgt.pattaSnapshot = null;
      tgt.updatedAt = Date.now();
    }
  }, { immediate: true })) return false;
  refreshGoalUi(['plan', 'insights']);
  showToast(`Restored "${g.name}" to Paused.`);
  return true;
}

export function toggleCompanionTrack(goalId: GoalId): boolean {
  if (!ensureWritable()) return false;
  const g = findGoalById(goalId);
  if (!g || g.kind !== 'track' || isGoalTerminal(g) || g.id === state.workspace.activeGoalContextId) return false;
  const dirtyGoalIds: GoalId[] = [g.id];
  const wasActive = g.status === 'active';
  const res = storage.mutateGoalsWith((draft) => {
    const tgt = findGoalById(goalId, draft);
    if (!tgt || tgt.kind !== 'track' || isGoalTerminal(tgt)) return '';
    const now = Date.now();
    if (wasActive) {
      tgt.status = 'paused'; tgt.updatedAt = now;
      return '';
    }
    const prevActiveIds = new Set(getActiveCompanionTracks(draft).map((t) => t.id));
    applyGoalActivationInState(draft, tgt, now, dirtyGoalIds);
    const nextActiveIds = new Set(getActiveCompanionTracks(draft).map((t) => t.id));
    let evictedName = '';
    for (const oldId of prevActiveIds) {
      if (!nextActiveIds.has(oldId)) evictedName = findGoalById(oldId, draft)?.name || '';
    }
    return evictedName;
  }, { goalIds: dirtyGoalIds, immediate: true });
  if (!res.mutated) return false;
  refreshGoalUi(['plan', 'insights']);
  if (wasActive) showToast(`Removed "${g.name}" from active companions (Paused).`);
  else showToast(res.value
    ? `Added "${g.name}" as Companion Track (paused "${res.value}" — max ${MAX_ACTIVE_TRACKS}).`
    : `Added "${g.name}" as Companion Track.`);
  return true;
}

export function toggleGoalPausePanel(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || isGoalTerminal(g)) return false;
  const nextOpen = !gm.pauseOpen;
  resetGmSubpanels();
  gm.pauseOpen = nextOpen;
  if (gm.pauseOpen) {
    byInput('gm-pause-resume-date').value = g.pauseState?.resumeDate || '';
    byInput('gm-pause-note').value = g.pauseState?.note || '';
  }
  renderGoalManager(false);
  if (gm.pauseOpen) byIdOrNull('gm-pause-resume-date')?.focus();
  return true;
}

export function applyGoalActivationInState(draft: ScopedDraft<'goals'>, target: GoalRecord, now: number, dirtyGoalIds: GoalId[]): void {
  const maxGoalTs = draft.goals.reduce((m, g) => Math.max(m, Number(g.updatedAt) || 0), 0);
  const actTs = Math.max(now, maxGoalTs + 1);
  target.status = 'active';
  target.pauseState = null;
  target.closedAt = null;
  target.pattaSnapshot = null;
  target.updatedAt = actTs;
  if (!dirtyGoalIds.includes(target.id)) dirtyGoalIds.push(target.id);

  if (target.kind === 'goal') {
    for (const g of draft.goals) {
      if (g.kind === 'goal' && g.id !== target.id && g.status === 'active') {
        g.status = 'paused'; g.updatedAt = now;
        if (!dirtyGoalIds.includes(g.id)) dirtyGoalIds.push(g.id);
      }
    }
  } else {
    const peerTracks = draft.goals.filter((g) => g.kind === 'track' && g.id !== target.id && g.status === 'active');
    peerTracks.sort((a, b) => {
      if (a.id === draft.workspace.activeGoalContextId) return -1;
      if (b.id === draft.workspace.activeGoalContextId) return 1;
      return ((Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)) || ((Number(b.sortOrder) || 0) - (Number(a.sortOrder) || 0));
    });
    const nextTracks = [target.id, ...peerTracks.map((g) => g.id)];
    while (nextTracks.length > MAX_ACTIVE_TRACKS) {
      const evictedId = nextTracks.pop();
      const evicted = evictedId ? findGoalById(evictedId, draft) : null;
      if (evicted && evicted.status === 'active') {
        evicted.status = 'paused'; evicted.updatedAt = now;
        if (!dirtyGoalIds.includes(evicted.id)) dirtyGoalIds.push(evicted.id);
      }
    }
  }
}

function findGoalContextFallback(leavingId: GoalId): ReadonlyGoalRecord | null {
  return state.goals.find((item) => item.id !== leavingId && item.status === 'active')
    || state.goals.find((item) => item.id !== leavingId && !isGoalTerminal(item))
    || null;
}

function handoffActiveGoalContextInState(draft: ScopedDraft<'goals' | 'workspace' | 'local'>, fallbackId: GoalId, now: number, dirtyGoalIds: GoalId[]): void {
  const fb = fallbackId ? findGoalById(fallbackId, draft) : null;
  if (!fb) return;
  if (fb.status !== 'active') applyGoalActivationInState(draft, fb, now, dirtyGoalIds);
  draft.workspace.activeGoalContextId = fb.id;
  const nextDom = getActiveDomains(fb)[0];
  if (nextDom) { draft.workspace.activeDomainId = nextDom.id; draft.local.posture = nextDom.defaultPosture; }
}

function refreshGoalUi(scopes: readonly InvalidateScope[] = ['plan']): void {
  renderGoalManager(false);
  syncFocusIfActive(renderGoalStrip);
  invalidateViews(scopes);
}

function buildPattaSnapshot(stats: FinalizedBlockAgg, reflection: string): PattaSnapshot {
  return {
    totalMinutes: stats.totalMinutes, totalBlocks: stats.totalBlocks,
    activeDays: stats.activeDays, peakHour: stats.peakHour,
    topDomains: stats.topDomains.map((d) => ({ ...d })), reflection
  };
}

function findActiveCycleForSelectedTrack(cycleId: CycleId): { goal: ReadonlyTrackItem; cycle: ReadonlyTrackCycle } | null {
  const g = getSelectedGoal();
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return null;
  const cy = (g.cycles || []).find((item) => item.id === cycleId && item.status === 'active');
  return cy ? { goal: g, cycle: cy } : null;
}

function renderAfterGoalLifecycleChange(wasContext: boolean, forceSessionLog = false): void {
  let clearedStage = false;
  let detachedLive = false;
  if (wasContext) {
    const ctxGoalId = state.workspace.activeGoalContextId || null;
    const ctxDomainId = state.workspace.activeDomainId || null;
    clearedStage = clearStagedPlannedBlock(ctxGoalId, ctxDomainId);
    detachedLive = detachActiveBlockIfGoalMismatch(ctxGoalId);
    syncActiveFocusContext();
  }
  renderGoalManager(false);
  syncFocusIfActive(() => {
    renderGoalStrip();
    if (clearedStage) renderClockTick();
    renderStageChrome(); renderDomainAndIntent(); renderGuardrails();
    if (forceSessionLog || detachedLive) renderSessionLog();
    else if (wasContext && focusUi.daylineComposerOpen) renderDaylineComposer();
  });
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
}

export function pauseSelectedGoal(resumeDateOverride: IsoDateKey | null = null, noteOverride: string | null = null): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || isGoalTerminal(g)) return false;
  const isContext = g.id === state.workspace.activeGoalContextId;
  const fallback = isContext ? findGoalContextFallback(g.id) : null;
  if (isContext && !fallback) {
    showToast('Keep at least one active or planned Goal/Track before pausing this item.');
    return false;
  }
  const rawResume = resumeDateOverride !== null ? resumeDateOverride : byInput('gm-pause-resume-date').value;
  const resumeDate: IsoDateKey | null = isValidIsoDate(rawResume) ? rawResume : null;
  const rawNote = noteOverride !== null ? noteOverride : byInput('gm-pause-note').value;
  const note = String(rawNote || '').trim().slice(0, 160);
  const goalId = g.id;
  const dirtyGoalIds: GoalId[] = [goalId];
  if (!storage.mutateGoals((draft) => {
    const tgt = findGoalById(goalId, draft);
    if (!tgt || isGoalTerminal(tgt)) return;
    const now = Date.now();
    tgt.status = 'paused';
    tgt.pauseState = { pausedAt: tgt.pauseState?.pausedAt || now, resumeDate, note };
    tgt.updatedAt = now;
    if (isContext && fallback) handoffActiveGoalContextInState(draft, fallback.id, now, dirtyGoalIds);
  }, { workspace: isContext, local: isContext, goalIds: dirtyGoalIds, immediate: true })) return false;
  gm.pauseOpen = false;
  renderAfterGoalLifecycleChange(isContext);
  showToast(resumeDate ? `Paused "${g.name}" (resume ${formatDateNice(resumeDate, false)}).` : `Paused "${g.name}".`);
  return true;
}

export function setSelectedGoalPlanned(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.status !== 'paused') return false;
  const goalId = g.id;
  if (!storage.mutateGoal(goalId, (tgt) => {
    if (tgt.status !== 'paused') return;
    tgt.status = 'planned';
    tgt.pauseState = null;
    tgt.updatedAt = Date.now();
  }, { immediate: true })) return false;
  gm.pauseOpen = false;
  refreshGoalUi(['plan', 'insights']);
  showToast(`Moved "${g.name}" to Planned.`);
  return true;
}

export function toggleGoalCompletePanel(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const nextOpen = !gm.completeOpen;
  resetGmSubpanels();
  gm.completeOpen = nextOpen;
  if (gm.completeOpen) byTextArea('gm-complete-reflection').value = '';
  renderGoalManager(false);
  if (gm.completeOpen) byIdOrNull('gm-complete-reflection')?.focus();
  return true;
}

export function completeSelectedGoal(reflectionOverride: string | null = null): boolean {
  if (!ensureWritable()) return false;
  if (!ensureFullHistoryReady('Loading full history before freezing summary plate — try again in a moment.')) return false;
  const g = getSelectedGoal();
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const isContext = g.id === state.workspace.activeGoalContextId;
  const fallback = isContext ? findGoalContextFallback(g.id) : null;
  if (isContext && !fallback) {
    showToast('Create or restore another Goal/Track before completing your only open focus.');
    return false;
  }
  const reflection = String(reflectionOverride !== null ? reflectionOverride : byTextArea('gm-complete-reflection').value).trim().slice(0, 500);
  const stats = computeGoalCompletionStats(state, g);
  const goalId = g.id;
  const dirtyGoalIds: GoalId[] = [goalId];
  if (!storage.mutateGoals((draft) => {
    const tgt = findGoalById(goalId, draft);
    if (!tgt || tgt.kind !== 'goal' || isGoalTerminal(tgt)) return;
    const now = Date.now();
    tgt.status = 'completed';
    tgt.pauseState = null;
    tgt.closedAt = now;
    tgt.updatedAt = now;
    tgt.pattaSnapshot = buildPattaSnapshot(stats, reflection);
    if (isContext && fallback) handoffActiveGoalContextInState(draft, fallback.id, now, dirtyGoalIds);
  }, { workspace: isContext, local: isContext, goalIds: dirtyGoalIds, immediate: true })) return false;
  gm.completeOpen = false;
  gm.confirmDeleteId = null;
  renderAfterGoalLifecycleChange(isContext);
  showToast(`Completed "${g.name}" — summary plate saved.`);
  return true;
}

export function openGoalPhaseEditor(phaseId: PhaseId | null = null): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const phases = Array.isArray(g.phases) ? g.phases : [];
  const existing = phaseId ? (phases.find((p) => p.id === phaseId) || null) : null;
  if (phaseId && !existing) return false;
  if (!existing && phases.length >= MAX_PHASES_PER_GOAL) {
    showToast(`Limit of ${MAX_PHASES_PER_GOAL} phases per Goal reached.`);
    return false;
  }
  gm.pauseOpen = false;
  gm.completeOpen = false;
  gm.phaseFormOpen = true;
  gm.editingPhaseId = existing ? existing.id : null;
  byInput('gm-phase-name').value = existing ? existing.name : '';
  byInput('gm-phase-start').value = existing ? (existing.startDate || '') : '';
  byInput('gm-phase-end').value = existing ? (existing.endDate || '') : '';
  byInput('gm-phase-note').value = existing ? (existing.focusNote || '') : '';
  renderGoalManager(false);
  byIdOrNull('gm-phase-name')?.focus();
  return true;
}

export function closeGoalPhaseEditor(): void {
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  renderGoalManager(false);
}

export function saveGoalPhase(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.kind !== 'goal' || isGoalTerminal(g)) return false;
  const name = byInput('gm-phase-name').value.trim().slice(0, 48);
  if (!name) {
    showToast('Enter a phase name.');
    byId('gm-phase-name').focus();
    return false;
  }
  const rawStart = byInput('gm-phase-start').value;
  const startDate: IsoDateKey | null = isValidIsoDate(rawStart) ? rawStart : null;
  const rawEnd = byInput('gm-phase-end').value;
  const validEnd: IsoDateKey | null = isValidIsoDate(rawEnd) ? rawEnd : null;
  const endDate: IsoDateKey | null = (startDate && validEnd && validEnd < startDate) ? startDate : validEnd;
  const focusNote = byInput('gm-phase-note').value.trim().slice(0, 160);
  const editId = gm.editingPhaseId;
  const goalId = g.id;
  if (!editId && (g.phases?.length || 0) >= MAX_PHASES_PER_GOAL) {
    showToast(`Limit of ${MAX_PHASES_PER_GOAL} phases per Goal reached.`);
    return false;
  }
  if (editId && !g.phases.some((p) => p.id === editId)) return false;
  const phaseRes = storage.mutateGoalWith(goalId, (tgt) => {
    if (tgt.kind !== 'goal') return false;
    let saved = false;
    if (editId) {
      const existing = tgt.phases.find((p) => p.id === editId);
      if (existing) {
        existing.name = name;
        existing.startDate = startDate;
        existing.endDate = endDate;
        existing.focusNote = focusNote;
        saved = true;
      }
    } else if (tgt.phases.length < MAX_PHASES_PER_GOAL) {
      tgt.phases.push({ id: makeId('phs'), name, startDate, endDate, focusNote });
      saved = true;
    }
    if (saved) {
      const dated = tgt.phases
        .filter((p): p is GoalPhase & { startDate: IsoDateKey } => p.startDate !== null)
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.endDate ?? '').localeCompare(b.endDate ?? ''));
      const undated = tgt.phases.filter((p) => !p.startDate);
      tgt.phases = [...dated, ...undated];
      tgt.updatedAt = Date.now();
    }
    return saved;
  }, { immediate: true });
  if (!phaseRes.mutated || !phaseRes.value) return false;
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  refreshGoalUi(['plan']);
  showToast(editId ? `Updated phase "${name}".` : `Added phase "${name}".`);
  return true;
}

export function openTrackCycleEditor(cycleId: CycleId | null = null): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return false;
  const cycles = Array.isArray(g.cycles) ? g.cycles : [];
  if (!cycleId && cycles.length >= MAX_CYCLES_PER_TRACK) {
    showToast(`Limit of ${MAX_CYCLES_PER_TRACK} cycles per Track reached.`);
    return false;
  }
  resetGmSubpanels();
  gm.cycleFormOpen = true;
  if (cycleId) {
    const existing = cycles.find((cy) => cy.id === cycleId && cy.status === 'active');
    if (!existing) {
      gm.cycleFormOpen = false;
      showToast('Closed cycles keep a frozen snapshot and cannot be edited.');
      return false;
    }
    gm.editingCycleId = existing.id;
    byInput('gm-cycle-name').value = existing.name;
    byInput('gm-cycle-start').value = existing.startDate || '';
    byInput('gm-cycle-end').value = existing.endDate || '';
    byInput('gm-cycle-target-days').value = String(existing.weeklyTargetDays || 4);
    byInput('gm-cycle-target-blocks').value = String(existing.weeklyTargetBlocks || 12);
  } else {
    gm.editingCycleId = null;
    byInput('gm-cycle-name').value = '';
    byInput('gm-cycle-start').value = getActiveDateKey();
    byInput('gm-cycle-end').value = '';
    byInput('gm-cycle-target-days').value = '4';
    byInput('gm-cycle-target-blocks').value = '12';
  }
  renderGoalManager(false);
  byIdOrNull('gm-cycle-name')?.focus();
  return true;
}

export function closeTrackCycleEditor(): void {
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  renderGoalManager(false);
}

export function saveTrackCycle(): boolean {
  if (!ensureWritable()) return false;
  const g = getSelectedGoal();
  if (!g || g.kind !== 'track' || isGoalTerminal(g)) return false;
  const name = byInput('gm-cycle-name').value.trim().slice(0, 48);
  if (!name) {
    showToast('Enter a cycle name.');
    byId('gm-cycle-name').focus();
    return false;
  }
  const rawStart = byInput('gm-cycle-start').value;
  const startDate: IsoDateKey | null = isValidIsoDate(rawStart) ? rawStart : null;
  const rawEnd = byInput('gm-cycle-end').value;
  const validEnd: IsoDateKey | null = isValidIsoDate(rawEnd) ? rawEnd : null;
  const endDate: IsoDateKey | null = (startDate && validEnd && validEnd < startDate) ? startDate : validEnd;
  const weeklyTargetDays = clampInt(byInput('gm-cycle-target-days').value, 1, 7, 4);
  const weeklyTargetBlocks = clampInt(byInput('gm-cycle-target-blocks').value, 1, 112, 12);
  const editId = gm.editingCycleId;
  const goalId = g.id;
  if (!editId && (g.cycles?.length || 0) >= MAX_CYCLES_PER_TRACK) {
    showToast(`Limit of ${MAX_CYCLES_PER_TRACK} cycles per Track reached.`);
    return false;
  }
  if (editId && !g.cycles.some((cy) => cy.id === editId && cy.status === 'active')) return false;
  const cycleRes = storage.mutateGoalWith(goalId, (tgt) => {
    if (tgt.kind !== 'track') return false;
    let saved = false;
    if (editId) {
      const existing = tgt.cycles.find((cy) => cy.id === editId && cy.status === 'active');
      if (existing) {
        existing.name = name;
        existing.startDate = startDate;
        existing.endDate = endDate;
        existing.weeklyTargetDays = weeklyTargetDays;
        existing.weeklyTargetBlocks = weeklyTargetBlocks;
        saved = true;
      }
    } else if (tgt.cycles.length < MAX_CYCLES_PER_TRACK) {
      tgt.cycles.push({
        id: makeId('cyc'), name, startDate, endDate, weeklyTargetDays, weeklyTargetBlocks,
        status: 'active', closedAt: null, pattaSnapshot: null
      });
      saved = true;
    }
    if (saved) {
      const dated = tgt.cycles.filter((c): c is TrackCycle & { startDate: IsoDateKey } => c.startDate !== null).sort((a, b) => a.startDate.localeCompare(b.startDate));
      const undated = tgt.cycles.filter((c) => !c.startDate);
      tgt.cycles = [...dated, ...undated];
      tgt.updatedAt = Date.now();
    }
    return saved;
  }, { immediate: true });
  if (!cycleRes.mutated || !cycleRes.value) return false;
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  refreshGoalUi(['plan']);
  showToast(editId ? `Updated cycle "${name}".` : `Added cycle "${name}".`);
  return true;
}

export function openCloseTrackCyclePanel(cycleId: CycleId): boolean {
  if (!ensureWritable()) return false;
  const hit = findActiveCycleForSelectedTrack(cycleId);
  if (!hit) return false;
  resetGmSubpanels();
  gm.closingCycleId = hit.cycle.id;
  byTextArea('gm-cycle-close-reflection').value = '';
  renderGoalManager(false);
  byIdOrNull('gm-cycle-close-reflection')?.focus();
  return true;
}

export function closeTrackCycle(cycleId: CycleId, reflectionOverride: string | null = null): boolean {
  if (!ensureWritable()) return false;
  if (!ensureFullHistoryReady('Loading full history before closing cycle — try again in a moment.')) return false;
  const hit = findActiveCycleForSelectedTrack(cycleId);
  if (!hit) return false;
  const { goal: g, cycle: cy } = hit;
  const todayKey = getActiveDateKey();
  const reflection = String(reflectionOverride !== null ? reflectionOverride : byTextArea('gm-cycle-close-reflection').value).trim().slice(0, 500);
  const stats = computeCycleStats(state, g, cy, todayKey);
  const goalId = g.id;
  const closeRes = storage.mutateGoalWith(goalId, (tgt) => {
    if (tgt.kind !== 'track') return '';
    const tgtCy = tgt.cycles.find((item) => item.id === cycleId && item.status === 'active');
    if (!tgtCy) return '';
    const now = Date.now();
    tgtCy.status = 'closed';
    tgtCy.closedAt = now;
    if (!tgtCy.endDate) tgtCy.endDate = (tgtCy.startDate && todayKey < tgtCy.startDate) ? tgtCy.startDate : todayKey;
    tgtCy.pattaSnapshot = buildPattaSnapshot(stats, reflection);
    tgt.updatedAt = now;
    return tgtCy.name;
  }, { immediate: true });
  if (!closeRes.mutated || !closeRes.value) return false;
  gm.closingCycleId = null;
  refreshGoalUi(['plan']);
  showToast(`Closed cycle "${closeRes.value}" — snapshot archived.`);
  return true;
}

function removeSelectedGoalSubitem(expectedKind: GoalKind, itemId: string): string {
  if (!ensureWritable()) return '';
  const g = getSelectedGoal();
  if (!g || g.kind !== expectedKind || isGoalTerminal(g)) return '';
  const exists = g.kind === 'track'
    ? g.cycles.some((item) => item.id === itemId)
    : g.phases.some((item) => item.id === itemId);
  if (!exists) return '';
  const goalId = g.id;
  const remRes = storage.mutateGoalWith(goalId, (tgt) => {
    if (expectedKind === 'track' && tgt.kind === 'track') {
      const pos = tgt.cycles.findIndex((item) => item.id === itemId);
      if (pos < 0) return '';
      const removed = tgt.cycles.splice(pos, 1)[0]?.name || '';
      tgt.updatedAt = Date.now();
      return removed;
    }
    if (expectedKind === 'goal' && tgt.kind === 'goal') {
      const pos = tgt.phases.findIndex((item) => item.id === itemId);
      if (pos < 0) return '';
      const removed = tgt.phases.splice(pos, 1)[0]?.name || '';
      tgt.updatedAt = Date.now();
      return removed;
    }
    return '';
  }, { immediate: true });
  return remRes.mutated ? remRes.value : '';
}

export function deleteTrackCycle(cycleId: CycleId): boolean {
  const removedName = removeSelectedGoalSubitem('track', cycleId);
  if (!removedName) return false;
  if (gm.editingCycleId === cycleId) { gm.cycleFormOpen = false; gm.editingCycleId = null; }
  if (gm.closingCycleId === cycleId) gm.closingCycleId = null;
  refreshGoalUi(['plan']);
  showToast(`Removed cycle "${removedName}".`);
  return true;
}

export function deleteGoalPhase(phaseId: PhaseId): boolean {
  const removedName = removeSelectedGoalSubitem('goal', phaseId);
  if (!removedName) return false;
  if (gm.editingPhaseId === phaseId) { gm.phaseFormOpen = false; gm.editingPhaseId = null; }
  refreshGoalUi(['plan']);
  showToast(`Removed phase "${removedName}".`);
  return true;
}

export function deleteSelectedGoal(): boolean {
  if (!ensureWritable()) return false;
  if (!ensureFullHistoryReady('Loading full history to verify logged sessions — try again in a moment.')) return false;
  const g = getSelectedGoal();
  if (!g || !isGoalTerminal(g) || state.goals.length <= 1) return false;
  const refStats = computeGoalCompletionStats(state, g);
  if (refStats.referencedBlocks > 0) {
    showToast(`Cannot hard-delete "${g.name}" — ${refStats.referencedBlocks} logged ${refStats.referencedBlocks === 1 ? 'block references' : 'blocks reference'} it. Keep it archived.`);
    return false;
  }
  if (gm.confirmDeleteId !== g.id) {
    gm.confirmDeleteId = g.id;
    const noteCnt = g.domains.filter((d) => noteRepo.hasKey(domainNoteKey(d.id))).length + (noteRepo.hasKey(goalNoteKey(g.id)) ? 1 : 0);
    renderGoalManager(false);
    const stateWord = g.status === 'completed' ? 'completed' : 'retired';
    showToast(noteCnt > 0
      ? `Tap "Confirm Delete" again to permanently remove this ${stateWord} item and its ${noteCnt} ${noteCnt === 1 ? 'note' : 'notes'}.`
      : `Tap "Confirm Delete" again to permanently remove this ${stateWord} item.`);
    return false;
  }
  const goalId = g.id;
  const name = g.name;
  const orphanNoteKeys = [goalNoteKey(goalId), ...g.domains.map((d) => domainNoteKey(d.id))];
  const touchedCalIds = typedValues(state.calendar).filter((e) => e.goalId === goalId).map((e) => e.id);
  gm.confirmDeleteId = null;
  if (!storage.mutateGoals((draft) => {
    const now = Date.now();
    for (const cid of touchedCalIds) {
      const calEvt = draft.calendar?.[cid];
      if (calEvt) { calEvt.goalId = null; calEvt.updatedAt = now; }
    }
    draft.goals = draft.goals.filter((item) => item.id !== goalId);
  }, { deletedGoalId: goalId, calendarIds: touchedCalIds, immediate: true })) return false;
  noteRepo.deleteMany(orphanNoteKeys);
  if (notesUi.pinnedDomainId && g.domains.some((d) => d.id === notesUi.pinnedDomainId)) {
    notesUi.pinnedDomainId = null;
  }
  if (planUi.evtDraftGoalId === goalId) planUi.evtDraftGoalId = null;
  gm.selectedGoalId = getActiveGoal().id;
  renderGoalManager(true);
  syncFocusIfActive(renderGoalStrip);
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  showToast(`Deleted "${name}".`);
  return true;
}

export function toggleDomainPosture(goalId: GoalId, domId: DomainId): boolean {
  if (!ensureWritable()) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom) return false;
  const nextPosture: Posture = dom.defaultPosture === 'standing' ? 'seated' : 'standing';
  const isActiveDom = goalId === state.workspace.activeGoalContextId && domId === state.workspace.activeDomainId;
  if (!storage.mutateGoals((draft) => {
    const tgtGoal = findGoalById(goalId, draft);
    const tgt = tgtGoal ? tgtGoal.domains.find((d) => d.id === domId) : null;
    if (!tgt || !tgtGoal) return;
    tgt.defaultPosture = nextPosture;
    tgtGoal.updatedAt = Date.now();
    if (isActiveDom) draft.local.posture = nextPosture;
  }, { local: isActiveDom, goalId, immediate: true })) return false;
  const liveActive = isTimerRunning() && isActiveDom;
  if (liveActive) {
    writeLiveTimer();
    if (shellUi.activeView === 'focus') renderDaylinePulse(true);
  }
  renderGoalManager(false);
  syncFocusIfActive(() => { renderDomainAndIntent(); renderStageChrome(); renderGuardrails(); });
  invalidateViews(liveActive ? ['insights', 'plan'] : ['insights']);
  return true;
}

export function archiveDomain(goalId: GoalId, domId: DomainId): boolean {
  const g = findGoalById(goalId);
  if (!g || !ensureWritable() || getActiveDomains(g).length <= 1) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom) return false;
  const domName = dom.name;
  const wasActiveDom = goalId === state.workspace.activeGoalContextId && domId === state.workspace.activeDomainId;
  if (!storage.mutateGoals((draft) => {
    const tgtGoal = findGoalById(goalId, draft);
    const tgtDom = tgtGoal ? tgtGoal.domains.find((d) => d.id === domId) : null;
    if (!tgtGoal || !tgtDom || getActiveDomains(tgtGoal).length <= 1) return;
    tgtDom.archived = true;
    tgtGoal.updatedAt = Date.now();
    syncActiveDomainPosture(draft, tgtGoal);
  }, { workspace: wasActiveDom, local: wasActiveDom, goalId, immediate: true })) return false;
  let clearedStage = false;
  if (wasActiveDom) {
    clearedStage = clearStagedPlannedBlock(goalId, state.workspace.activeDomainId || null);
    syncActiveFocusContext();
  }
  renderGoalManager(false);
  syncFocusIfActive(() => {
    if (clearedStage) renderClockTick();
    if (wasActiveDom) { renderGuardrails(); if (focusUi.daylineComposerOpen) renderDaylineComposer(); }
    renderDomainAndIntent(); renderStageChrome(); renderRestView();
  });
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  showToast(`Archived domain "${domName}".`);
  return true;
}

export function restoreDomain(goalId: GoalId, domId: DomainId): boolean {
  if (!ensureWritable()) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom || !dom.archived) return false;
  const domName = dom.name;
  if (!storage.mutateGoal(goalId, (tgtGoal) => {
    const tgtDom = tgtGoal.domains.find((d) => d.id === domId);
    if (tgtDom) { tgtDom.archived = false; tgtGoal.updatedAt = Date.now(); }
  }, { immediate: true })) return false;
  renderGoalManager(false);
  syncFocusIfActive(renderDomainAndIntent);
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  showToast(`Restored domain "${domName}".`);
  return true;
}

export function activateGoal(goalId: GoalId, scrollIntoView = false): boolean {
  const target = findGoalById(goalId);
  if (!target || !confirmClearCompletedSnapshot(target)) return false;
  const openDomains = getActiveDomains(target);
  const nextDom = openDomains[0];
  const dirtyGoalIds: GoalId[] = [target.id];
  if (!storage.mutateWorkspace((draft) => {
    const mutTarget = findGoalById(target.id, draft);
    if (!mutTarget) return;
    applyGoalActivationInState(draft, mutTarget, Date.now(), dirtyGoalIds);
    draft.workspace.activeGoalContextId = mutTarget.id;
    if (nextDom) { draft.workspace.activeDomainId = nextDom.id; draft.local.posture = nextDom.defaultPosture; }
  }, { local: true, goalIds: dirtyGoalIds, immediate: true })) return false;
  const clearedStage = clearStagedPlannedBlock(target.id, nextDom?.id || null);
  const detachedLive = detachActiveBlockIfGoalMismatch(target.id);
  syncActiveFocusContext();
  syncFocusIfActive(() => {
    renderGoalStrip(scrollIntoView);
    if (clearedStage) renderClockTick();
    renderStageChrome();
    renderDomainAndIntent();
    renderGuardrails();
    renderRestView();
    if (detachedLive) renderSessionLog();
    else if (focusUi.daylineComposerOpen) renderDaylineComposer();
  });
  renderNotesDrawer();
  invalidateViews(['plan', 'insights']);
  return true;
}
