/* =========================================================================
 * 6A. MODAL CONTROLLER, NOTES, FOCUS, DAY & GUARDRAIL ACTIONS
 * ========================================================================= */
import { HEADLINE_DEBOUNCE_MS, MAX_BLOCKS_PER_DAY, NOTE_MAX_CHARS, SCRATCH_KEY } from '../core/constants';

import {
  clampInt, dateKeyOffset, formatDateNice, formatTimeNow,
  isValidIsoDate, isValidRating, parseClockToMin, parseIsoDate, slugifyName, typedEntries
} from '../core/utils';

import {
  byId,
  byIdOrNull,
  byIdOrNullAs,
  byInput,
  delData,
  downloadFile,
  getVisibleFocusables,
  modalDom
} from '../core/dom';

import { getFrictionRules, getRailModules, getRestActivities, isGoalTerminal, sanitizeDayCutoff } from '../core/schema';

import { activeDateKey, findGoalById, state } from '../core/store';

import {
  domainNoteKey, findDomainContext, getActiveDomain, getActiveDomains, getActiveGoal,
  getDayReadOnly, getInscribedFocusBlocks, goalNoteKey, resolveDayRhythm
} from '../core/selectors';

import { computeInsights } from '../core/analytics';

import { noteRepo, storage } from '../storage/engine';

import {
  armSessionDelete,
  checkMidnightRollover,
  clearSessionDeleteArm,
  emitBlockLifecycle,
  focusUi,
  getActiveDateKey,
  gm,
  insightsUi,
  mlUi,
  notesUi,
  planUi,
  resetFocusDaylineComposer,
  resetGmSubpanels,
  resetPlanEventFormState,
  resetPlanSketchFormState,
  resetSettingsSubpanels,
  setDataUiState,
  setFocusUiState,
  setGoalManagerSelection,
  setGoalManagerState,
  setInsightsFilters,
  setManualLogTarget,
  setNotesDrawerState,
  setPlanUiState,
  setSettingsUiState,
  setShellState,
  settingsUi,
  shellUi,
  showToast,
  syncAppNav
} from '../runtime/state';
import { playChime } from '../runtime/cues';

import {
  clearStagedPlannedBlock,
  isTimerIdle,
  isTimerRunning,
  logFocusBlock,
  syncActiveFocusContext,
  syncIdleTimerFromState,
  writeLiveTimer
} from '../timer/engine';
import {
  renderDaylinePulse
} from '../views/dayline';
import {
  renderClockTick,
  renderFocusMode,
  renderGuardrails,
  renderSessionLog
} from '../views/focus';
import { ensureModalMounted, isModalMounted, renderManualLogModal } from '../views/modals';

import {
  cancelNotesSearchPending, getEffectiveNoteTarget, getNotesDiaryDateKey, renderNotesDrawer,
  renderNotesSearch, renderNotesStatus
} from '../views/notes';

import {
  renderDomainAllocCard, renderHeatmapCard, renderInsightsView,
  renderRhythmCard, updateHeatmapSelection
} from '../views/insights';

import { renderPlanView } from '../views/plan-sheet';

import {
  batchUiUpdates,
  invalidateViews,
  renderAll,
  renderFocusWorkspace,
  runViewTransition,
  syncFocusIfActive,
  syncRecoveryModalReadOnly,
  syncWorkspaceDom
} from '../views/shell';

import type {
  Block,
  DomainId,
  GoalId,
  InsightsResult,
  InsightsUi,
  IsoDateKey,
  ModalId,
  NoteKey,
  NotesMap,
  NotesUi,
  Posture,
  ReadonlyDomainRecord,
  ReadonlyGoalRecord,
  ReadonlyWorkspaceState,
  RuleId,
  SyncHint
} from '../types/index';

const notesDom = modalDom('notes-drawer');
const mlDom = modalDom('manual-log-modal');
const recoveryDom = modalDom('recovery-modal');


interface CloseModalOptions {
  skipFlush?: boolean;
  skipNavSync?: boolean;
  skipFocusRestore?: boolean;
  preserveTrigger?: boolean;
}

interface DomainNoteAppendTarget {
  goal: ReadonlyGoalRecord;
  dom: ReadonlyDomainRecord;
  destKey: NoteKey;
}

let lastFocusedModalTrigger: HTMLElement | null = null;
export function clearLastFocusedModalTrigger(): void {
  lastFocusedModalTrigger = null;
}

type AppendDomainNoteResult =
  | { ok: false; reason: 'empty' | 'full' }
  | { ok: true; destKey: NoteKey; goalId: GoalId; domName: string; appended: string };

export const MODAL_IDS: readonly ModalId[] = [
  'notes-drawer', 'goal-manager-modal', 'manual-log-modal',
  'data-modal', 'recovery-modal', 'settings-modal'
];

export const getOpenModal = (): HTMLElement | null =>
  MODAL_IDS.map((id) => byIdOrNull(id)).find((m): m is HTMLElement => Boolean(m && !m.hidden)) || null;

export function openModal(
  id: ModalId,
  focusSelector?: string | null,
  onBeforeFocus?: (() => void) | null
): void {
  checkMidnightRollover();
  const modal = byId(id);
  const alreadyOpen = !modal.hidden;
  let replacedModal = false;
  for (const otherId of MODAL_IDS) {
    if (otherId !== id && !byIdOrNull(otherId)?.hidden) {
      closeModal(otherId, { skipNavSync: true, skipFocusRestore: true, preserveTrigger: true });
      replacedModal = true;
    }
  }
  if (!alreadyOpen && !replacedModal) {
    lastFocusedModalTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  ensureModalMounted(id);
  modal.hidden = false;
  document.body.classList.add('modal-open');
  if (typeof onBeforeFocus === 'function') onBeforeFocus();
  const preferred = focusSelector ? modal.querySelector<HTMLElement>(focusSelector) : null;
  const preferredDisabled = Boolean(preferred && 'disabled' in preferred && preferred.disabled);
  const target = (preferred && !preferredDisabled && !preferred.hidden && preferred.offsetParent !== null)
    ? preferred
    : (getVisibleFocusables(modal)[0] || null);
  target?.focus();
  syncAppNav((replacedModal || alreadyOpen) ? 'replace' : 'push');
}

export function closeModal(id: ModalId, opts: CloseModalOptions = {}): void {
  const modal = byIdOrNull(id);
  if (!modal || modal.hidden) return;
  if (id === 'notes-drawer' && !opts.skipFlush) void noteRepo.flush();
  modal.hidden = true;
  if (id === 'settings-modal') resetSettingsSubpanels();
  if (id === 'goal-manager-modal') { resetGmSubpanels(); setGoalManagerState({ renamingDomainId: null, confirmDeleteId: null }); }
  if (id === 'manual-log-modal') { setManualLogTarget({ dateKey: null }); }
  if (id === 'data-modal') { setDataUiState({ pasteOpen: false }); }
  if (id === 'notes-drawer') {
    if (isModalMounted('notes-drawer')) delData(notesDom.byTextArea('notes-textarea'), 'noteKey');
    resetNotesSearch();
    renderNotesSearch();
    const btn = byId('btn-open-notes');
    btn.setAttribute('aria-expanded', 'false');
    btn.classList.remove('is-on');
  }
  if (!getOpenModal()) {
    document.body.classList.remove('modal-open');
    if (remoteSyncPending && !opts.skipFocusRestore) void maybeApplyRemoteSync();
  }
  if (!opts.skipFocusRestore) {
    lastFocusedModalTrigger?.focus();
    lastFocusedModalTrigger = null;
  } else if (!opts.preserveTrigger && !getOpenModal()) {
    lastFocusedModalTrigger = null;
  }
  if (!opts.skipNavSync) syncAppNav('pop-if-match');
}

export function saveActiveNoteDraft(rawBody: string): boolean {
  const target = getEffectiveNoteTarget();
  const mode = storage.getMode();
  if (mode === 'init' || (mode === 'idb' && !noteRepo.isLoaded(target.key))) return false;
  const hadDiary = target.dateKey ? noteRepo.hasKey(target.key) : false;
  const ok = noteRepo.save(target.key, rawBody, false);
  renderNotesStatus();
  if (ok && target.dateKey) {
    const hasDiaryNow = Boolean(String(rawBody || '').trim());
    if (hadDiary !== hasDiaryNow) invalidateViews(['plan']);
  }
  return ok;
}

export function openNotesDrawer(
  tab?: NotesUi['tab'] | null,
  dateKey: IsoDateKey | null = null,
  pinnedDomainId: DomainId | null = null
): void {
  checkMidnightRollover();
  const nextTab: NotesUi['tab'] = (tab === 'scratch' || tab === 'domain' || tab === 'diary') ? tab : notesUi.tab;
  setNotesDrawerState({
    tab: nextTab,
    ...(isValidIsoDate(dateKey) ? { diaryDateKey: dateKey === activeDateKey ? null : dateKey } : {}),
    pinnedDomainId: (nextTab === 'domain' && pinnedDomainId) ? pinnedDomainId : null
  });
  if (!byId('notes-drawer').hidden) {
    byIdOrNull('notes-textarea')?.focus();
    syncAppNav('replace');
  } else {
    openModal('notes-drawer', '#notes-textarea', () => renderNotesDrawer(true));
  }
  if (storage.getMode() === 'idb' && !noteRepo.isIndexHydrated()) {
    void noteRepo.ensureIndex();
  }
}

export function setNotesTab(nextTab: NotesUi['tab']): boolean {
  const clean: NotesUi['tab'] = (nextTab === 'domain' || nextTab === 'diary') ? nextTab : 'scratch';
  if (notesUi.tab === clean) return false;
  void noteRepo.flush();
  setNotesDrawerState({ tab: clean });
  byIdOrNull('notes-textarea')?.focus();
  syncAppNav('replace');
  return true;
}

export function selectNotesDomain(pickedId: DomainId | null): void {
  void noteRepo.flush();
  setNotesDrawerState({ pinnedDomainId: (!pickedId || pickedId === getActiveDomain().id) ? null : pickedId });
  syncAppNav('replace');
}

export function jumpNotesToActiveDomain(): void {
  void noteRepo.flush();
  setNotesDrawerState({ pinnedDomainId: null });
  notesDom.byId('notes-textarea').focus();
  syncAppNav('replace');
}

export function openNotesSearchHit(key: NoteKey, domainId: DomainId | null, diaryDate: string): void {
  void noteRepo.flush();
  let patch: Partial<NotesUi>;
  if (key === SCRATCH_KEY) {
    patch = { tab: 'scratch' };
  } else if (key.startsWith('diary:')) {
    const dk = diaryDate || key.slice(6);
    if (!isValidIsoDate(dk)) return;
    patch = { tab: 'diary', diaryDateKey: dk === getActiveDateKey() ? null : dk };
  } else if (key.startsWith('goal:')) {
    showToast('Goal strategy notes open in a future update — included in backups & exports.');
    return;
  } else {
    if (!domainId || !findDomainContext(domainId)) {
      showToast('That domain was removed — note is kept for export only.');
      return;
    }
    patch = { tab: 'domain', pinnedDomainId: domainId === getActiveDomain().id ? null : domainId };
  }
  const willAutoRender = (patch.tab !== undefined && patch.tab !== notesUi.tab)
    || (patch.pinnedDomainId !== undefined && patch.pinnedDomainId !== notesUi.pinnedDomainId)
    || (patch.diaryDateKey !== undefined && patch.diaryDateKey !== notesUi.diaryDateKey);
  batchUiUpdates(() => {
    setNotesDrawerState(patch);
    resetNotesSearch();
  });
  if (!willAutoRender) renderNotesDrawer(true);
  notesDom.byId('notes-textarea').focus();
  syncAppNav('pop-if-match');
}

function resetNotesSearch(): void {
  setNotesDrawerState({ searchOpen: false, searchQuery: '' });
  cancelNotesSearchPending();
}

export function toggleNotesSearch(force: boolean | null = null): boolean {
  const next = typeof force === 'boolean' ? force : !notesUi.searchOpen;
  if (notesUi.searchOpen === next) return false;
  setNotesDrawerState({ searchOpen: next, ...(next ? {} : { searchQuery: '' }) });
  if (!next && isModalMounted('notes-drawer')) notesDom.byInput('notes-search-input').value = '';
  renderNotesSearch();
  if (next) byIdOrNull('notes-search-input')?.focus();
  else byIdOrNull('notes-textarea')?.focus();
  syncAppNav(next ? 'push' : 'pop-if-match');
  return true;
}

export function setDiaryDate(dateKey: IsoDateKey): boolean {
  if (!isValidIsoDate(dateKey)) return false;
  void noteRepo.flush();
  setNotesDrawerState({ tab: 'diary', diaryDateKey: dateKey === activeDateKey ? null : dateKey });
  syncAppNav('replace');
  return true;
}

export function shiftDiaryDate(delta: number, savedOnly = false): boolean {
  const dir = delta < 0 ? -1 : 1;
  const cur = getNotesDiaryDateKey();
  if (savedOnly) {
    const savedDates = noteRepo.listKeys()
      .filter((k) => k.startsWith('diary:'))
      .map((k) => k.slice(6))
      .filter(isValidIsoDate)
      .sort();
    const target = dir < 0
      ? savedDates.filter((d) => d < cur).pop()
      : savedDates.find((d) => d > cur);
    if (!target) {
      showToast(dir < 0 ? 'No earlier saved diary entries.' : 'No later saved diary entries.');
      return false;
    }
    return setDiaryDate(target);
  }
  return setDiaryDate(dateKeyOffset(cur, dir));
}

export function openDiaryForDate(dateKey: IsoDateKey | null = null): boolean {
  const cleanKey = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  openNotesDrawer('diary', cleanKey);
  return true;
}

function appendToActiveDomainNote(chunk: string, targetCtx: DomainNoteAppendTarget | null = null): AppendDomainNoteResult {
  const clean = String(chunk || '').trim();
  if (!clean) return { ok: false, reason: 'empty' };
  const goal = targetCtx?.goal || getActiveGoal();
  const dom = targetCtx?.dom || getActiveDomain();
  const destKey = targetCtx?.destKey || domainNoteKey(dom.id);
  const existing = noteRepo.getCached(destKey)?.body || '';
  const stamp = `[${getActiveDateKey()} ${formatTimeNow()}]`;
  const appended = existing ? `${existing.trimEnd()}\n\n${stamp}\n${clean}` : `${stamp}\n${clean}`;
  if (appended.length > NOTE_MAX_CHARS) {
    showToast(`Target Domain Note is full (max ${NOTE_MAX_CHARS.toLocaleString()} chars).`);
    return { ok: false, reason: 'full' };
  }
  return { ok: true, destKey, goalId: goal.id, domName: dom.name, appended };
}

export function insertScratchStamp(): void {
  if (notesUi.tab !== 'scratch' && notesUi.tab !== 'diary') return;
  if (!ensureWritable()) return;
  if (storage.getMode() === 'idb' && !noteRepo.isLoaded(getEffectiveNoteTarget().key)) return;
  const ta = notesDom.byTextArea('notes-textarea');
  const val = ta.value;
  const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : val.length;
  const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : val.length;
  const prefix = (start > 0 && val[start - 1] !== '\n') ? '\n' : '';
  const stamp = `${prefix}[${formatTimeNow()}] `;
  if (val.length - (end - start) + stamp.length > NOTE_MAX_CHARS) {
    showToast(`Note is at the ${NOTE_MAX_CHARS.toLocaleString()}-character limit.`);
    return;
  }
  const next = val.slice(0, start) + stamp + val.slice(end);
  ta.value = next;
  const pos = Math.min(next.length, start + stamp.length);
  ta.setSelectionRange?.(pos, pos);
  saveActiveNoteDraft(next);
  ta.focus();
}

let movingScratch = false;
export async function moveScratchToActiveDomain(): Promise<void> {
  if (movingScratch || notesUi.tab !== 'scratch') return;
  if (!ensureWritable()) return;
  if (storage.getMode() === 'idb' && !noteRepo.isLoaded(SCRATCH_KEY)) return;
  const ta = notesDom.byTextArea('notes-textarea');
  const fullText = noteRepo.getCached(SCRATCH_KEY)?.body || '';
  if (!fullText.trim()) return;

  const selStart = ta.selectionStart;
  const selEnd = ta.selectionEnd;
  const hasSelection = typeof selStart === 'number' && typeof selEnd === 'number' && selEnd > selStart && fullText.slice(selStart, selEnd).trim().length > 0;
  const chunk = (hasSelection ? fullText.slice(selStart, selEnd) : fullText).trim();
  const remaining = hasSelection
    ? (fullText.slice(0, selStart) + fullText.slice(selEnd)).replace(/\n{3,}/g, '\n\n').trim()
    : '';

  const goal = getActiveGoal();
  const dom = getActiveDomain();
  const destKey = domainNoteKey(dom.id);
  const moveBtn = byIdOrNullAs('btn-notes-move', HTMLButtonElement);
  movingScratch = true;
  if (moveBtn) moveBtn.disabled = true;
  ta.readOnly = true;
  try {
    await noteRepo.load(destKey);
    if (storage.getMode() === 'idb' && !noteRepo.isLoaded(destKey)) {
      showToast('Could not load target Domain Note — try again.');
      return;
    }
    if ((noteRepo.getCached(SCRATCH_KEY)?.body || '') !== fullText) {
      showToast('Scratchpad changed while loading — try moving again.');
      return;
    }
    const res = appendToActiveDomainNote(chunk, { goal, dom, destKey });
    if (!res.ok) return;
    if (!noteRepo.save(res.destKey, res.appended, false)) return;
    noteRepo.save(SCRATCH_KEY, remaining, true);
    delData(ta, 'noteKey');
    renderNotesDrawer(true);
    showToast(`Appended to ${res.domName} Note.`);
  } finally {
    movingScratch = false;
    const curMode = storage.getMode();
    ta.readOnly = curMode === 'readonly' || curMode === 'init' || (curMode === 'idb' && !noteRepo.isLoaded(getEffectiveNoteTarget().key));
    renderNotesStatus();
  }
}

export async function exportCurrentNoteMd(): Promise<void> {
  const target = getEffectiveNoteTarget();
  const rec = await noteRepo.load(target.key);
  if (!rec || !rec.body.trim()) return;
  const dateKey = getActiveDateKey();
  const title = target.kind === 'scratch'
    ? 'Ekagra Patta Scratchpad'
    : (target.kind === 'diary'
        ? `Ekagra Patta Diary — ${formatDateNice(target.dateKey, true)}`
        : `${target.goal.name} — ${target.domain.name}`);
  const fname = target.kind === 'scratch'
    ? `ekagrapatta-scratchpad-${dateKey}.md`
    : (target.kind === 'diary'
        ? `ekagrapatta-diary-${target.dateKey}.md`
        : `ekagrapatta-${slugifyName(target.goal.name)}-${slugifyName(target.domain.name)}-${dateKey}.md`);
  const md = `# ${title}\n\n_Exported ${dateKey} ${formatTimeNow()}_\n\n${rec.body}\n`;
  downloadFile(fname, md, 'text/markdown;charset=utf-8');
  showToast(`Exported ${fname}`);
}

export function buildAllNotesMarkdown(
  s: ReadonlyWorkspaceState = state,
  dateKey: IsoDateKey = getActiveDateKey(),
  notesMap: NotesMap | null = null
): string {
  let notes: NotesMap;
  if (notesMap !== null) {
    notes = notesMap;
  } else if (s === state) {
    const cached: NotesMap = {};
    for (const k of noteRepo.listKeys()) {
      const rec = noteRepo.getCached(k);
      if (rec) cached[k] = rec;
    }
    notes = cached;
  } else {
    notes = {};
  }
  const parts: string[] = [`# Ekagra Patta Notes Export (${dateKey})\n`];
  const scratch = notes[SCRATCH_KEY];
  if (scratch && scratch.body.trim()) parts.push(`## Scratchpad\n\n${scratch.body}\n`);
  const exportedKeys = new Set<NoteKey>([SCRATCH_KEY]);
  for (const g of (s?.goals || [])) {
    const goalBlocks: string[] = [];
    const gk = goalNoteKey(g.id);
    exportedKeys.add(gk);
    const goalRec = notes[gk];
    if (goalRec && goalRec.body.trim()) goalBlocks.push(`### Strategy Note\n\n${goalRec.body}\n`);
    for (const d of (g.domains || [])) {
      const k = domainNoteKey(d.id);
      exportedKeys.add(k);
      const rec = notes[k];
      if (rec && rec.body.trim()) goalBlocks.push(`### ${d.name}${d.archived ? ' (Archived)' : ''}\n\n${rec.body}\n`);
    }
    if (goalBlocks.length > 0) parts.push(`## ${g.name}\n\n${goalBlocks.join('\n')}`);
  }
  const diaryEntries = typedEntries(notes)
    .filter(([k, rec]) => k.startsWith('diary:') && Boolean(rec.body.trim()))
    .sort((a, b) => b[0].localeCompare(a[0]));
  if (diaryEntries.length > 0) {
    const diaryBlocks = diaryEntries.map(([k, rec]) => {
      exportedKeys.add(k);
      const dk = k.slice(6);
      return `### ${formatDateNice(dk, true)} (${dk})\n\n${rec.body}\n`;
    });
    parts.push(`## Diary Entries\n\n${diaryBlocks.join('\n')}`);
  }
  const extraBlocks: string[] = [];
  for (const [k, rec] of typedEntries(notes)) {
    if (!exportedKeys.has(k) && rec && rec.body.trim()) extraBlocks.push(`### ${k}\n\n${rec.body}\n`);
  }
  if (extraBlocks.length > 0) parts.push(`## Other Notes\n\n${extraBlocks.join('\n')}`);
  return parts.join('\n---\n\n');
}

export async function exportAllNotesMd(): Promise<boolean> {
  let allNotes: NotesMap;
  try {
    allNotes = await noteRepo.exportAll();
  } catch (_err) {
    showToast('Could not read notes — Markdown export cancelled.');
    return false;
  }
  const dateKey = getActiveDateKey();
  const fname = `ekagrapatta-all-notes-${dateKey}.md`;
  downloadFile(fname, buildAllNotesMarkdown(state, dateKey, allNotes), 'text/markdown;charset=utf-8');
  showToast(`Exported ${fname}`);
  return true;
}

let remoteSyncPending = false;
let remoteSyncHint: SyncHint | null = null;
let remoteSyncMulti = false;
let remoteSyncSawReplaceAll = false;
let remoteSyncWriteIdleQueued = false;

export function hasPendingRemoteSync(): boolean { return remoteSyncPending; }

export function clearPendingRemoteSync(): void {
  remoteSyncPending = false;
  remoteSyncHint = null;
  remoteSyncMulti = false;
  remoteSyncSawReplaceAll = false;
  remoteSyncWriteIdleQueued = false;
}

export function flushPendingRemoteSync(): void {
  if (remoteSyncPending) void maybeApplyRemoteSync();
}

export function scheduleWriteIdleRemoteFlush(): void {
  if (!remoteSyncPending || remoteSyncWriteIdleQueued) return;
  remoteSyncWriteIdleQueued = true;
  Promise.resolve().then(() => {
    remoteSyncWriteIdleQueued = false;
    flushPendingRemoteSync();
  });
}

export async function maybeApplyRemoteSync(hint: SyncHint | null = null): Promise<boolean> {
  if (hint) {
    if (hint.changed?.replaceAll) remoteSyncSawReplaceAll = true;
    if (remoteSyncPending) remoteSyncMulti = true;
    else remoteSyncHint = hint;
  }
  const useHint: SyncHint | null = remoteSyncMulti
    ? (remoteSyncSawReplaceAll ? { kind: 'state', changed: { replaceAll: true } } : null)
    : (hint || remoteSyncHint);
  const activeEl = document.activeElement;
  const tag = activeEl?.tagName || '';
  const isEditable = activeEl instanceof HTMLElement && activeEl.isContentEditable;
  const hasInlineEditor = Boolean(focusUi.daylineComposerOpen || planUi.eventFormOpen || planUi.sketchFormOpen);
  if (
    document.hidden || isTimerRunning() || getOpenModal() || hasInlineEditor
    || isEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    || storage.isSyncBusyOrDirty(useHint)
  ) {
    remoteSyncPending = true;
    return false;
  }
  remoteSyncPending = false;
  remoteSyncHint = null;
  remoteSyncMulti = false;
  remoteSyncSawReplaceAll = false;
  const updated = await storage.syncFromRemote(useHint);
  if (!updated && storage.isSyncBusyOrDirty(useHint)) {
    if (useHint?.changed?.replaceAll) remoteSyncSawReplaceAll = true;
    if (remoteSyncPending) remoteSyncMulti = true;
    else if (useHint) remoteSyncHint = useHint;
    remoteSyncPending = true;
    return false;
  }
  if (updated) {
    syncIdleTimerFromState();
    checkMidnightRollover();
    reconcileUiSelectionsAfterSync();
    renderAll();
  }
  return updated;
}

export function reconcileUiSelectionsAfterSync(): void {
  batchUiUpdates(() => {
  const todayBlocks = state.days[activeDateKey]?.blocks || [];
  if (focusUi.daylineSelectedId && !todayBlocks.some((b) => b.id === focusUi.daylineSelectedId)) {
    setFocusUiState({ daylineSelectedId: null });
  }
  if (focusUi.daylineEditId && !todayBlocks.some((b) => b.id === focusUi.daylineEditId && (b.state === 'anchored' || b.state === 'bead'))) {
    resetFocusDaylineComposer();
  }
  const planKey = planUi.selectedDateKey || activeDateKey;
  const planBlocks = state.days[planKey]?.blocks || [];
  if (planUi.selectedBlockId && !planBlocks.some((b) => b.id === planUi.selectedBlockId)) {
    setPlanUiState({ selectedBlockId: null });
  }
  if (planUi.editingBlockId && !planBlocks.some((b) => b.id === planUi.editingBlockId && (b.state === 'anchored' || b.state === 'bead'))) {
    resetPlanSketchFormState();
  }
  if (planUi.editingEventId && !state.calendar[planUi.editingEventId]) {
    resetPlanEventFormState();
  }
  if (planUi.evtDraftGoalId && !findGoalById(planUi.evtDraftGoalId)) {
    setPlanUiState({ evtDraftGoalId: null });
  }
  const isInscribedSessionKeyLive = (sessionKey: string): boolean => {
    const sep = sessionKey.indexOf(':');
    if (sep <= 0) return false;
    const dk = sessionKey.slice(0, sep);
    const blkId = sessionKey.slice(sep + 1);
    if (!isValidIsoDate(dk) || !blkId) return false;
    return getInscribedFocusBlocks(state.days[dk]).some((b) => b.id === blkId);
  };
  if (focusUi.confirmDeleteSessionKey && !isInscribedSessionKeyLive(focusUi.confirmDeleteSessionKey)) {
    clearSessionDeleteArm();
  }
  if (focusUi.ratingSessionKey && !isInscribedSessionKeyLive(focusUi.ratingSessionKey)) {
    setFocusUiState({ ratingSessionKey: null });
  }
  if (focusUi.igniteFloorIdx !== null) {
    setFocusUiState({ igniteFloorIdx: null });
  }
  const rituals = getRestActivities(state);
  if (focusUi.restListOpen && rituals.length <= 1) setFocusUiState({ restListOpen: false });
  if (settingsUi.editingRestId && !rituals.some((r) => r.id === settingsUi.editingRestId)) {
    setSettingsUiState({ editingRestId: null });
  }
  const cues = getFrictionRules(state);
  if (settingsUi.editingRuleId && !cues.some((r) => r.id === settingsUi.editingRuleId)) {
    setSettingsUiState({ editingRuleId: null });
  }
  if (!getRailModules(state).cues) {
    setSettingsUiState({ cuesOpen: false, editingRuleId: null });
  }
  if (settingsUi.editingSeasonId && !(state.config.seasons || []).some((sn) => sn.id === settingsUi.editingSeasonId)) {
    setSettingsUiState({ seasonFormOpen: false, editingSeasonId: null });
  }
  if (notesUi.pinnedDomainId && !findDomainContext(notesUi.pinnedDomainId)) {
    setNotesDrawerState({ pinnedDomainId: null });
  }
  if (gm.confirmDeleteId) {
    const delGoal = findGoalById(gm.confirmDeleteId);
    if (!delGoal || !isGoalTerminal(delGoal) || state.goals.length <= 1) setGoalManagerState({ confirmDeleteId: null });
  }
  if (gm.selectedGoalId) {
    const selGoal = findGoalById(gm.selectedGoalId);
    if (!selGoal) {
      setGoalManagerSelection(getActiveGoal().id);
    } else {
      const openSelDoms = getActiveDomains(selGoal);
      if (gm.renamingDomainId && !openSelDoms.some((d) => d.id === gm.renamingDomainId)) {
        setGoalManagerState({ renamingDomainId: null });
      }
      if (gm.pauseOpen && isGoalTerminal(selGoal)) {
        setGoalManagerState({ pauseOpen: false });
      }
      if (gm.completeOpen && (selGoal.kind !== 'goal' || isGoalTerminal(selGoal))) {
        setGoalManagerState({ completeOpen: false });
      }
      if (selGoal.kind !== 'goal' || isGoalTerminal(selGoal)) {
        if (gm.phaseFormOpen || gm.editingPhaseId !== null) {
          setGoalManagerState({ phaseFormOpen: false, editingPhaseId: null });
        }
      } else if (gm.editingPhaseId && !selGoal.phases.some((ph) => ph.id === gm.editingPhaseId)) {
        setGoalManagerState({ phaseFormOpen: false, editingPhaseId: null });
      }
      if (selGoal.kind !== 'track' || isGoalTerminal(selGoal)) {
        if (gm.cycleFormOpen || gm.editingCycleId !== null || gm.closingCycleId !== null) {
          setGoalManagerState({ cycleFormOpen: false, editingCycleId: null, closingCycleId: null });
        }
      } else {
        if (gm.editingCycleId && !selGoal.cycles.some((cy) => cy.id === gm.editingCycleId)) {
          setGoalManagerState({ cycleFormOpen: false, editingCycleId: null });
        }
        if (gm.closingCycleId && !selGoal.cycles.some((cy) => cy.id === gm.closingCycleId && cy.status === 'active')) {
          setGoalManagerState({ closingCycleId: null });
        }
      }
    }
  }
  if (mlUi.goalId) {
    const mlGoal = findGoalById(mlUi.goalId);
    if (!mlGoal || isGoalTerminal(mlGoal)) {
      const fallbackGoal = getActiveGoal();
      const fallbackDom = getActiveDomains(fallbackGoal)[0] || getActiveDomain();
      setManualLogTarget({ goalId: fallbackGoal.id, domainId: fallbackDom.id, posture: fallbackDom.defaultPosture });
    } else {
      const openDoms = getActiveDomains(mlGoal);
      if (!mlUi.domainId || !openDoms.some((d) => d.id === mlUi.domainId)) {
        const fallbackDom = openDoms[0] || getActiveDomain();
        setManualLogTarget({ domainId: fallbackDom.id, posture: fallbackDom.defaultPosture });
      }
    }
  }
  });
}

export function ensureWritable(msg = 'Storage is read-only — changes cannot be saved in an older app version.'): boolean {
  const mode = storage.getMode();
  if (mode === 'readonly') {
    showToast(msg);
    return false;
  }
  if (mode === 'init') {
    showToast('Loading workspace…');
    return false;
  }
  return true;
}

export function toggleTheme(): boolean {
  const next = state.device.theme === 'dark' ? 'light' : 'dark';
  if (!storage.mutateDevice((draft) => { draft.device.theme = next; }, { affectsViews: false })) return false;
  return true;
}

export function toggleGrayscale(): boolean {
  const next = !state.device.grayscale;
  if (!storage.mutateDevice((draft) => { draft.device.grayscale = next; }, { affectsViews: false })) return false;
  return true;
}

export function toggleChime(): boolean {
  const next = !state.device.chime;
  if (!storage.mutateDevice((draft) => { draft.device.chime = next; }, { affectsViews: false })) return false;
  if (next) playChime('rest-done');
  return true;
}

export function setAutoRest(checked: boolean): boolean {
  const next = Boolean(checked);
  if (!storage.mutateConfig((draft) => { draft.config.autoRest = next; })) {
    byInput('chk-auto-rest').checked = state.config.autoRest;
    return false;
  }
  return true;
}

export function setIntentText(rawVal: string, immediate = true): boolean {
  const val = String(rawVal || '').slice(0, 100);
  if (!storage.mutateLocal((draft) => { draft.local.intentText = val; })) return false;
  syncActiveFocusContext(true, !immediate);
  if (!isTimerIdle()) invalidateViews(['plan']);
  return true;
}

export function toggleFrictionRule(ruleId: RuleId, checked: boolean): boolean {
  const key = getActiveDateKey();
  const next = Boolean(checked);
  if (Boolean(state.days[key]?.friction?.[ruleId]) === next) return false;
  const ok = batchUiUpdates(() => {
    const mutated = storage.mutateDay(key, (day) => {
      if (next) day.friction[ruleId] = true;
      else delete day.friction[ruleId];
    }, { immediate: true });
    if (mutated) {
      const day = getDayReadOnly(state, key);
      if (next && getFrictionRules(state).every((r) => Boolean(day.friction[r.id]))) setFocusUiState({ frictionExpanded: false });
    }
    return mutated;
  });
  if (!ok) syncFocusIfActive(renderGuardrails);
  return ok;
}

export function toggleNapFree(): boolean {
  const key = getActiveDateKey();
  const next = !getDayReadOnly(state, key).napFree;
  if (!storage.mutateDay(key, (day) => { day.napFree = next; }, { immediate: true })) return false;
  return true;
}

interface PendingHeadlineJob {
  key: IsoDateKey;
  val: string;
  skipPlanRender: boolean;
  onCommitted?: (ok: boolean) => void;
}

let pendingHeadlineJob: PendingHeadlineJob | null = null;
let headlineDebounceId: ReturnType<typeof setTimeout> | null = null;

export function hasPendingDayHeadline(onlyKey?: IsoDateKey): boolean {
  if (!pendingHeadlineJob) return false;
  return onlyKey ? pendingHeadlineJob.key === onlyKey : true;
}

export function clearPendingDayHeadline(onlyKey?: IsoDateKey): void {
  if (onlyKey && pendingHeadlineJob && pendingHeadlineJob.key !== onlyKey) return;
  if (headlineDebounceId !== null) {
    clearTimeout(headlineDebounceId);
    headlineDebounceId = null;
  }
  pendingHeadlineJob = null;
}

export function flushPendingDayHeadline(immediate = true): boolean {
  if (headlineDebounceId !== null) {
    clearTimeout(headlineDebounceId);
    headlineDebounceId = null;
  }
  const job = pendingHeadlineJob;
  if (!job) return false;
  pendingHeadlineJob = null;
  const ok = saveDayHeadlineText(job.key, job.val, immediate, job.skipPlanRender);
  job.onCommitted?.(ok);
  return ok;
}

export function scheduleDayHeadlineSave(
  key: IsoDateKey | null | undefined,
  rawVal: string,
  opts: { immediate?: boolean; skipPlanRender?: boolean; onCommitted?: (ok: boolean) => void } = {}
): boolean {
  const mode = storage.getMode();
  if (mode === 'readonly' || mode === 'init') return false;
  const cleanKey = isValidIsoDate(key) ? key : getActiveDateKey();
  const val = String(rawVal || '').trim().slice(0, 300);
  if (pendingHeadlineJob && pendingHeadlineJob.key !== cleanKey) {
    flushPendingDayHeadline(true);
  }
  if (opts.immediate) {
    clearPendingDayHeadline(cleanKey);
    const ok = saveDayHeadlineText(cleanKey, val, true, Boolean(opts.skipPlanRender));
    opts.onCommitted?.(ok);
    return ok;
  }
  pendingHeadlineJob = {
    key: cleanKey,
    val,
    skipPlanRender: Boolean(opts.skipPlanRender),
    ...(opts.onCommitted ? { onCommitted: opts.onCommitted } : {})
  };
  if (headlineDebounceId !== null) clearTimeout(headlineDebounceId);
  headlineDebounceId = setTimeout(() => {
    headlineDebounceId = null;
    flushPendingDayHeadline(false);
  }, HEADLINE_DEBOUNCE_MS);
  return true;
}

export function saveDayHeadlineText(
  key: IsoDateKey | null | undefined,
  rawVal: string,
  immediate = false,
  skipPlanRender = false
): boolean {
  const mode = storage.getMode();
  if (mode === 'readonly' || mode === 'init') return false;
  const cleanKey = isValidIsoDate(key) ? key : getActiveDateKey();
  const val = String(rawVal || '').trim().slice(0, 300);
  if (pendingHeadlineJob && pendingHeadlineJob.key === cleanKey) {
    clearPendingDayHeadline(cleanKey);
  }
  const skipActiveViewRender = shellUi.activeView === 'focus' || (shellUi.activeView === 'plan' && skipPlanRender);
  const ok = storage.mutateDay(cleanKey, (day) => { day.headline = val; }, { immediate, skipActiveViewRender });
  return ok;
}

export function openRecoveryModal(): void {
  ensureModalMounted('recovery-modal');
  document.querySelectorAll<HTMLInputElement>('.recovery-check').forEach((cb) => { cb.checked = false; });
  recoveryDom.byInput('input-recovery-intent').value = '';
  syncRecoveryModalReadOnly();
  openModal('recovery-modal');
}

export function setFocusMode(next: boolean): void {
  checkMidnightRollover();
  const on = Boolean(next);
  const needsFocusView = on && shellUi.activeView !== 'focus';
  if (!needsFocusView && on === shellUi.focusMode) return;
  if (needsFocusView) {
    flushPendingDayHeadline(true);
    setShellState({ activeView: 'focus', focusMode: on });
    runViewTransition(() => {
      syncWorkspaceDom('focus');
      if (shellUi.dirtyViews.has('focus')) renderFocusWorkspace();
      renderFocusMode();
      renderClockTick();
    }, 'layout');
    syncAppNav('push');
    return;
  }
  setShellState({ focusMode: on });
  runViewTransition(() => { renderFocusMode(); }, 'layout');
  syncAppNav(on ? 'push' : 'pop-if-match');
}

export function setSessionRating(idx: number, nextVal: number, dayKeyOverride: IsoDateKey | null = null): void {
  if (!ensureWritable()) return;
  const key = (dayKeyOverride && isValidIsoDate(dayKeyOverride)) ? dayKeyOverride : getActiveDateKey();
  const day = state.days[key];
  const inscribed = getInscribedFocusBlocks(day);
  const target = inscribed[idx];
  if (!target) return;
  const clean = clampInt(nextVal, 1, 5, 0);
  if (!isValidRating(clean)) return;
  const targetId = target.id;
  const finalRating = target.rating === clean ? null : clean;
  batchUiUpdates(() => {
    storage.mutateDay(key, (rec) => {
      const blk = rec.blocks.find((b) => b.id === targetId);
      if (blk && blk.kind === 'focus' && blk.state === 'inscribed') blk.rating = finalRating;
    }, { immediate: true });
    setFocusUiState({ ratingSessionKey: null });
  });
  emitBlockLifecycle('block:rated', { dateKey: key, blockId: targetId, rating: finalRating });
}

export function openManualLogModal(dateKey: IsoDateKey | null = null): void {
  const todayKey = getActiveDateKey();
  const targetDate = (typeof dateKey === 'string' && isValidIsoDate(dateKey) && dateKey <= todayKey) ? dateKey : todayKey;
  const activeGoal = getActiveGoal();
  const activeDom = getActiveDomain();
  setManualLogTarget({
    dateKey: targetDate === todayKey ? null : targetDate,
    goalId: activeGoal.id,
    domainId: activeDom.id,
    minutes: state.config.focusMin,
    posture: state.local.posture,
    rating: null
  });
  ensureModalMounted('manual-log-modal');
  mlDom.byInput('ml-intent').value = '';
  mlDom.byInput('ml-time').value = targetDate === todayKey ? formatTimeNow() : '12:00';
  openModal('manual-log-modal', '#ml-intent', renderManualLogModal);
}

export function saveManualLog(): void {
  if (!ensureWritable()) return;
  const todayKey = getActiveDateKey();
  const targetKey = (mlUi.dateKey && isValidIsoDate(mlUi.dateKey) && mlUi.dateKey <= todayKey) ? mlUi.dateKey : todayKey;
  const minInp = mlDom.byInput('ml-minutes');
  const rawMin = minInp.value.trim();
  const parsedMin = Number(rawMin);
  if (!rawMin || !Number.isInteger(parsedMin) || parsedMin < 1 || parsedMin > 180) {
    showToast('Enter a whole number of minutes between 1 and 180.');
    minInp.focus();
    return;
  }
  const mins = parsedMin;
  const intent = mlDom.byInput('ml-intent').value.trim().slice(0, 100);
  const timeInp = mlDom.byInput('ml-time');
  const timeStr = timeInp.value.trim();
  const nowMs = Date.now();
  if ((state.days[targetKey]?.blocks?.length || 0) >= MAX_BLOCKS_PER_DAY) {
    showToast(`Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached.`);
    return;
  }
  const dt = parseIsoDate(targetKey) || new Date();
  dt.setHours(12, 0, 0, 0);
  let ts = targetKey === todayKey ? nowMs : dt.getTime();
  if (timeStr) {
    const parsedMinOfDay = parseClockToMin(timeStr);
    if (parsedMinOfDay === null) {
      showToast('Enter a valid time (HH:MM).');
      timeInp.focus();
      return;
    }
    const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
    if (cut > 0 && parsedMinOfDay < cut) dt.setDate(dt.getDate() + 1);
    dt.setHours(Math.floor(parsedMinOfDay / 60), parsedMinOfDay % 60, 0, 0);
    if (targetKey === todayKey && dt.getTime() > nowMs + 60000) {
      showToast('Finish time cannot be in the future.');
      timeInp.focus();
      return;
    }
    ts = targetKey === todayKey ? Math.min(nowMs, dt.getTime()) : dt.getTime();
  }
  const rawMlGoal = mlUi.goalId ? findGoalById(mlUi.goalId) : null;
  const goal = (rawMlGoal && !isGoalTerminal(rawMlGoal)) ? rawMlGoal : getActiveGoal();
  const openMlDoms = getActiveDomains(goal);
  const matchedDom = mlUi.domainId ? (openMlDoms.find((d) => d.id === mlUi.domainId) || null) : null;
  const dom = matchedDom || openMlDoms[0] || getActiveDomain();
  const effectivePosture = (rawMlGoal === goal && matchedDom) ? mlUi.posture : dom.defaultPosture;
  const logged = batchUiUpdates(() => {
    const out = logFocusBlock(targetKey, mins, false, {
      goalId: goal.id, domainId: dom.id, intent, posture: effectivePosture,
      ts, isManual: true, rating: mlUi.rating
    });
    if (!out) return 0;
    closeModal('manual-log-modal');
    return out;
  });
  if (!logged) return;
  showToast(targetKey === todayKey
    ? `Logged ${logged}m ${dom.name} session.`
    : `Logged ${logged}m ${dom.name} on ${formatDateNice(targetKey, false)}.`);
}

export function selectDomain(domainId: DomainId): boolean {
  const goal = getActiveGoal();
  const dom = getActiveDomains(goal).find((d) => d.id === domainId);
  if (!dom) return false;
  let clearedStage = false;
  const ok = batchUiUpdates(() => {
    if (!storage.mutateWorkspace((draft) => {
      draft.workspace.activeDomainId = dom.id;
      draft.local.posture = dom.defaultPosture;
    }, { local: true })) return false;
    clearedStage = clearStagedPlannedBlock(goal.id, dom.id);
    syncActiveFocusContext();
    return true;
  });
  if (!ok) return false;
  if (clearedStage && shellUi.activeView === 'focus') renderClockTick();
  return true;
}

export function setPosture(next: Posture): boolean {
  if (!storage.mutateLocal((draft) => { draft.local.posture = next; })) return false;
  if (!isTimerIdle()) {
    writeLiveTimer();
    if (shellUi.activeView === 'focus') renderDaylinePulse(true);
    invalidateViews(['plan']);
  }
  syncFocusIfActive(renderGuardrails);
  return true;
}

export function handleSessionDeleteClick(idx: number, rowKey: string, dayKeyOverride: IsoDateKey | null = null): void {
  const refreshArmSurface = (): void => {
    if (shellUi.activeView === 'plan') renderPlanView();
    else if (shellUi.activeView === 'focus') renderSessionLog();
    else invalidateViews(['focus', 'plan']);
  };
  if (!ensureWritable()) {
    if (focusUi.confirmDeleteSessionKey) { clearSessionDeleteArm(); refreshArmSurface(); }
    return;
  }
  const todayKey = getActiveDateKey();
  const key = (dayKeyOverride && isValidIsoDate(dayKeyOverride)) ? dayKeyOverride : todayKey;
  const day = state.days[key];
  const inscribed = getInscribedFocusBlocks(day);
  const target = inscribed[idx];
  if (!target) return;

  if (focusUi.confirmDeleteSessionKey !== rowKey) {
    armSessionDelete(rowKey, refreshArmSurface, 4000);
    refreshArmSurface();
    return;
  }

  clearSessionDeleteArm();
  const targetId = target.id;
  const res = batchUiUpdates(() => {
    setFocusUiState({ ratingSessionKey: null });
    const out = storage.mutateDayWith<Block | null>(key, (rec) => {
      const pos = rec.blocks.findIndex((b) => b.id === targetId);
      if (pos < 0) return null;
      const blk = rec.blocks.splice(pos, 1)[0] || null;
      if (!rec.floorPinned && getInscribedFocusBlocks(rec).length === 0) {
        rec.floorLocked = null;
      }
      return blk;
    }, { immediate: true });
    if (planUi.selectedBlockId === targetId) setPlanUiState({ selectedBlockId: null });
    if (focusUi.daylineSelectedId === targetId) setFocusUiState({ daylineSelectedId: null });
    return out;
  });
  if (res.mutated && res.value) {
    const removed = res.value;
    const mins = removed.state === 'inscribed' ? removed.actualMin : removed.plannedMin;
    emitBlockLifecycle('block:deleted', { dateKey: key, block: removed });
    showToast(key === todayKey
      ? `Removed ${mins}m session from today's log.`
      : `Removed ${mins}m session from ${formatDateNice(key, false)}.`);
  }
}

export function adjustFloor(delta: number): boolean {
  if (!ensureWritable()) return false;
  const todayKey = getActiveDateKey();
  const rhythm = resolveDayRhythm(state, todayKey);
  if (rhythm.isZeroRest) {
    showToast('Today is a Rest Day. Switch Day Rhythm in Plan or Settings to adjust floor.');
    return false;
  }
  const unit = rhythm.unit;
  const step = unit === 'minutes' ? 15 : 1;
  const minVal = unit === 'minutes' ? 15 : 1;
  const maxVal = unit === 'minutes' ? 720 : 16;
  const dir = delta < 0 ? -1 : (delta > 0 ? 1 : 0);
  if (dir === 0) return false;
  if (dir < 0 && rhythm.floor <= minVal) return false;
  if (dir > 0 && rhythm.floor >= maxVal) return false;
  const nextFloor = Math.min(maxVal, Math.max(minVal, rhythm.floor + dir * step));
  if (nextFloor === rhythm.floor) return false;
  if (!storage.mutateDay(todayKey, (day) => {
    day.floorLocked = { value: nextFloor, unit };
    day.floorPinned = true;
  }, { immediate: true })) return false;
  return true;
}

export function resetTodayFloorPin(): boolean {
  if (!ensureWritable()) return false;
  const todayKey = getActiveDateKey();
  const rec = state.days[todayKey];
  if (!rec || !rec.floorPinned) return false;
  const ok = storage.mutateDay(todayKey, (day, read) => {
    day.floorPinned = false;
    day.floorLocked = null;
    if (getInscribedFocusBlocks(day).length > 0) {
      const r = resolveDayRhythm(read, todayKey, day);
      day.floorLocked = { value: r.floor, unit: r.unit };
    }
  }, { immediate: true });
  if (!ok) return false;
  showToast("Reset today's floor back to your schedule.");
  return true;
}

function refreshInsightsCard(cardFn: (data: InsightsResult) => void): void {
  if (checkMidnightRollover()) return;
  if (shellUi.dirtyViews.has('insights')) renderInsightsView();
  else cardFn(computeInsights(state, insightsUi.range, activeDateKey, insightsUi.heatSpan));
}

export function setInsightsRange(nextRange: InsightsUi['range']): boolean {
  if (nextRange === insightsUi.range) return false;
  setInsightsFilters({ range: nextRange });
  if (!checkMidnightRollover()) renderInsightsView();
  return true;
}

export function setInsightsDomainScope(nextScope: InsightsUi['domainScope']): boolean {
  if (insightsUi.domainScope === nextScope) return false;
  setInsightsFilters({ domainScope: nextScope });
  refreshInsightsCard(renderDomainAllocCard);
  return true;
}

export function setInsightsRhythmTab(nextTab: InsightsUi['rhythmTab']): boolean {
  if (insightsUi.rhythmTab === nextTab) return false;
  setInsightsFilters({ rhythmTab: nextTab });
  refreshInsightsCard(renderRhythmCard);
  return true;
}

export function setInsightsHeatSpan(nextSpan: 30 | 90): boolean {
  if (insightsUi.heatSpan === nextSpan) return false;
  setInsightsFilters({ heatSpan: nextSpan });
  refreshInsightsCard(renderHeatmapCard);
  return true;
}

export function selectInsightsHeatKey(heatKey: IsoDateKey): void {
  setInsightsFilters({ selectedHeatKey: heatKey });
  updateHeatmapSelection(heatKey);
}
