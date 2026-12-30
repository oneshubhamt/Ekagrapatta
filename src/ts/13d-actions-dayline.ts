/* =========================================================================
 * 6D. DAYLINE SKETCHING, DRAG/RESIZE TIMING & FOCUS-LOADING ACTIONS
 * ========================================================================= */
import { BLOCK_BUCKETS, BLOCK_BUCKET_META, MAX_BLOCKS_PER_DAY } from './01-constants';
import {
  formatMinAsClock,
  clampInt, formatLogicalClock, fromLogicalDayMin, isOneOf,
  isValidIsoDate, makeId, parseClockToMin, toLogicalDayMin
} from './02a-utils-pure';
import { byIdOrNull, byInput, bySelect } from './02b-dom';
import { isGoalTerminal, sanitizeDayCutoff } from './03-schema';
import { activeDateKey, findDomainById, findGoalById, state } from './03a-store';
import { getActiveDomain, getActiveDomains, getActiveGoal, getCurrentDayBucket } from './03c-selectors';
import { storage } from './05c-storage-engine';
import { focusUi, getActiveDateKey, planUi, resetFocusDaylineComposer, shellUi, showToast } from './06-runtime';
import {
  clearStagedPlannedBlock, isBlockLiveActive, isRecoveryMode, isTimerIdle,
  getTimer, setTimerActiveBlock, stageTimerForBlock, syncStagedPlannedBlockDuration
} from './07-timer';
import {
  formatPlannedStartLabel, getBucketLabel, getDefaultSketchStartMin,
  getNowLocalMin, renderDaylineComposer, renderTodayDayline
} from './08a-dayline';
import { renderClockTick, renderDomainAndIntent, renderFloorAndStats, renderSessionLog, renderStageChrome } from './08b-render-focus';
import { renderNotesDrawer } from './10-render-notes';
import { getPlanSelectedKey } from './11c-render-plan-views';
import { renderPlanEditors } from './11d-render-plan-sheet';
import { invalidateViews, renderFocusWorkspace, setWorkspaceView, syncFocusIfActive } from './12-render-shell';
import { ensureWritable, flushPendingDayHeadline, flushPendingRemoteSync } from './13a-actions-focus';
import { applyGoalActivationInState } from './13c-actions-goals';
import type {
  AnchoredFocusBlock, BeadFocusBlock, BlockBucket, BlockId,
  GoalId, IsoDateKey, PlannedFocusBlock
} from './types/index';

export interface UpsertPlannedBlockInput {
  dateKey: IsoDateKey;
  kindMode?: 'anchored' | 'bead';
  bucket?: BlockBucket;
  startRaw: string;
  durRaw: string | number;
  intentRaw: string;
  editId?: BlockId | null;
  startFocusId?: string | null;
  durFocusId?: string | null;
}

export interface UpsertPlannedBlockResult {
  savedId: BlockId;
  isBead: boolean;
  bucket: BlockBucket | null;
  snappedStart: number | null;
  durMin: number;
}

export function setDaylineMode(nextMode: 'stream' | 'list'): boolean {
  const clean: 'stream' | 'list' = nextMode === 'list' ? 'list' : 'stream';
  if (focusUi.daylineMode === clean) return false;
  focusUi.daylineMode = clean;
  resetFocusDaylineComposer();
  renderSessionLog();
  return true;
}

export function setDaylineComposerKind(kind: 'anchored' | 'bead'): boolean {
  const clean: 'anchored' | 'bead' = kind === 'bead' ? 'bead' : 'anchored';
  if (focusUi.daylineDraftKind === clean) return false;
  focusUi.daylineDraftKind = clean;
  if (clean === 'bead' && !isOneOf(BLOCK_BUCKETS, focusUi.daylineDraftBucket)) {
    focusUi.daylineDraftBucket = getCurrentDayBucket(Date.now(), state.config.dayCutoffMin);
  }
  renderDaylineComposer();
  return true;
}

export function setPlanSketchKind(kind: 'anchored' | 'bead'): boolean {
  const clean: 'anchored' | 'bead' = kind === 'bead' ? 'bead' : 'anchored';
  if (planUi.sketchDraftKind === clean) return false;
  planUi.sketchDraftKind = clean;
  if (clean === 'bead' && !isOneOf(BLOCK_BUCKETS, planUi.sketchDraftBucket)) {
    planUi.sketchDraftBucket = 'anytime';
  }
  renderPlanEditors(getPlanSelectedKey());
  return true;
}

export function openDaylineComposer(
  startMin: number | null = null,
  editBlockId: BlockId | null = null,
  initialKind: 'anchored' | 'bead' | null = null
): boolean {
  if (!ensureWritable()) return false;
  const key = getActiveDateKey();
  if (editBlockId) {
    if (isBlockLiveActive(editBlockId)) { showToast('Finish or reset the active timer before editing this block.'); return false; }
    const blk = (state.days[key]?.blocks || []).find(
      (b): b is PlannedFocusBlock => b.kind === 'focus' && b.id === editBlockId && (b.state === 'anchored' || b.state === 'bead')
    );
    if (!blk) return false;
    focusUi.daylineMode = 'stream';
    focusUi.daylineComposerOpen = true;
    focusUi.daylineEditId = blk.id;
    focusUi.daylineDraftKind = blk.state === 'bead' ? 'bead' : 'anchored';
    focusUi.daylineDraftBucket = isOneOf(BLOCK_BUCKETS, blk.bucket) ? blk.bucket : getCurrentDayBucket(Date.now(), state.config.dayCutoffMin);
    const editStartMin = blk.state === 'anchored' ? blk.plannedStartMin : getDefaultSketchStartMin();
    const editDurMin = clampInt(blk.plannedMin, 5, 180, 25);
    byInput('dl-start-time').value = formatMinAsClock(editStartMin);
    byInput('dl-duration-min').value = String(editDurMin);
    byInput('dl-intent-input').value = blk.intent || '';
    renderSessionLog();
    byIdOrNull(blk.state === 'bead' ? 'dl-bucket-select' : 'dl-start-time')?.focus();
    return true;
  }
  focusUi.daylineMode = 'stream';
  focusUi.daylineComposerOpen = true;
  focusUi.daylineEditId = null;
  const fallbackStart = getDefaultSketchStartMin();
  focusUi.daylineDraftKind = initialKind === 'bead' ? 'bead' : 'anchored';
  focusUi.daylineDraftBucket = getCurrentDayBucket(Date.now(), state.config.dayCutoffMin);
  const newStartMin = (typeof startMin === 'number' && Number.isInteger(startMin))
    ? clampInt(startMin, 0, 1435, fallbackStart) : fallbackStart;
  const newDurMin = clampInt(state.config.focusMin, 5, 180, 25);
  byInput('dl-start-time').value = formatMinAsClock(newStartMin);
  byInput('dl-duration-min').value = String(newDurMin);
  byInput('dl-intent-input').value = '';
  renderSessionLog();
  byIdOrNull('dl-intent-input')?.focus();
  return true;
}

export function closeDaylineComposer(): void {
  const hadComposer = focusUi.daylineComposerOpen;
  resetFocusDaylineComposer();
  renderTodayDayline();
  if (hadComposer) flushPendingRemoteSync();
}

export function upsertPlannedBlock({
  dateKey, kindMode = 'anchored', bucket = 'anytime', startRaw, durRaw, intentRaw,
  editId = null, startFocusId = null, durFocusId = null
}: UpsertPlannedBlockInput): UpsertPlannedBlockResult | null {
  const isBead = kindMode === 'bead';
  let snappedStart: number | null = null;
  if (!isBead) {
    const parsedStart = parseClockToMin(startRaw);
    if (parsedStart === null) {
      showToast('Enter a valid start time (HH:MM).');
      if (startFocusId) byIdOrNull(startFocusId)?.focus();
      return null;
    }
    snappedStart = clampInt(Math.round(parsedStart / 5) * 5, 0, 1435, parsedStart);
  }
  const cleanBucket: BlockBucket | null = isBead ? (isOneOf(BLOCK_BUCKETS, bucket) ? bucket : 'anytime') : null;
  const rawDur = Number(durRaw);
  if (!Number.isFinite(rawDur) || rawDur < 5 || rawDur > 180) {
    showToast('Enter a duration between 5 and 180 minutes.');
    if (durFocusId) byIdOrNull(durFocusId)?.focus();
    return null;
  }
  const durMin = clampInt(Math.round(rawDur / 5) * 5, 5, 180, 25);
  const preDayBlocks = state.days[dateKey]?.blocks;
  const editTargetExists = Boolean(
    editId && preDayBlocks?.some((b) => b.kind === 'focus' && b.id === editId && (b.state === 'anchored' || b.state === 'bead'))
  );
  if (!editTargetExists && (preDayBlocks?.length || 0) >= MAX_BLOCKS_PER_DAY) {
    showToast(`Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached.`);
    return null;
  }
  const intent = String(intentRaw || '').trim().slice(0, 100);
  const goal = getActiveGoal();
  const dom = getActiveDomain();
  const res = storage.mutateDayWith<BlockId | null>(dateKey, (day) => {
    if (editId) {
      const existingIdx = day.blocks.findIndex(
        (b) => b.kind === 'focus' && b.id === editId && (b.state === 'anchored' || b.state === 'bead')
      );
      const existing = existingIdx >= 0 ? day.blocks[existingIdx] : undefined;
      if (existing && existing.kind === 'focus' && (existing.state === 'anchored' || existing.state === 'bead')) {
        const nextBlock: PlannedFocusBlock = isBead || snappedStart === null
          ? {
              id: existing.id, kind: 'focus', state: 'bead',
              goalId: existing.goalId, domainId: existing.domainId, intent, posture: existing.posture,
              bucket: cleanBucket || 'anytime', plannedStartMin: null, plannedMin: durMin,
              startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: existing.ref
            }
          : {
              id: existing.id, kind: 'focus', state: 'anchored',
              goalId: existing.goalId, domainId: existing.domainId, intent, posture: existing.posture,
              bucket: null, plannedStartMin: snappedStart, plannedMin: durMin,
              startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: existing.ref
            };
        day.blocks[existingIdx] = nextBlock;
        return nextBlock.id;
      }
    }
    if (day.blocks.length >= MAX_BLOCKS_PER_DAY) return null;
    const base = {
      id: makeId('blk'), kind: 'focus' as const, goalId: goal.id, domainId: dom.id,
      intent, posture: state.local.posture, plannedMin: durMin,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    const blk: PlannedFocusBlock = isBead || snappedStart === null
      ? { ...base, state: 'bead', bucket: cleanBucket || 'anytime', plannedStartMin: null }
      : { ...base, state: 'anchored', bucket: null, plannedStartMin: snappedStart };
    day.blocks.push(blk);
    return blk.id;
  }, { immediate: true });
  const savedId = res.mutated ? res.value : null;
  if (savedId && editId && dateKey === activeDateKey && isTimerIdle() && !isRecoveryMode() && getTimer().activeBlockId === savedId) {
    const durSynced = syncStagedPlannedBlockDuration(savedId, durMin);
    let intentChanged = false;
    if (state.local.intentText !== intent) {
      storage.mutateLocal((draft) => { draft.local.intentText = intent; });
      intentChanged = true;
    }
    if (intentChanged || durSynced) {
      syncFocusIfActive(() => {
        if (intentChanged) renderDomainAndIntent();
        if (durSynced) { renderStageChrome(); renderClockTick(); }
      });
    }
  }
  return savedId ? { savedId, isBead, bucket: cleanBucket, snappedStart, durMin } : null;
}

export function deletePlannedBlock(dateKey: IsoDateKey, blockId: BlockId): boolean {
  if (dateKey === activeDateKey && isBlockLiveActive(blockId)) {
    showToast('Finish or reset the active timer before removing this block.');
    return false;
  }
  const preBlocks = state.days[dateKey]?.blocks;
  if (!preBlocks || !preBlocks.some((b) => b.id === blockId && (b.state === 'anchored' || b.state === 'bead'))) return false;
  const res = storage.mutateDayWith(dateKey, (day) => {
    const pos = day.blocks.findIndex((b) => b.id === blockId && (b.state === 'anchored' || b.state === 'bead'));
    if (pos < 0) return false;
    day.blocks.splice(pos, 1);
    return true;
  }, { immediate: true });
  if (!res.mutated || !res.value) return false;
  if (dateKey === activeDateKey && getTimer().activeBlockId === blockId) {
    if (isTimerIdle() && !isRecoveryMode()) {
      clearStagedPlannedBlock();
      syncFocusIfActive(() => { renderStageChrome(); renderClockTick(); });
    } else {
      setTimerActiveBlock(null);
    }
  }
  if (focusUi.daylineSelectedId === blockId) focusUi.daylineSelectedId = null;
  if (focusUi.daylineEditId === blockId) resetFocusDaylineComposer();
  if (planUi.selectedBlockId === blockId) planUi.selectedBlockId = null;
  return true;
}

export function pinUnscheduledBlock(dateKey: IsoDateKey | null | undefined, blockId: BlockId, explicitStartMin: number | null = null): boolean {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  if (key === activeDateKey && isBlockLiveActive(blockId)) {
    showToast('Finish or reset the active timer before pinning this block.');
    return false;
  }
  const curBlk = (state.days[key]?.blocks || []).find(
    (b): b is BeadFocusBlock => b.kind === 'focus' && b.id === blockId && b.state === 'bead'
  );
  if (!curBlk) return false;
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const bucketDefault = BLOCK_BUCKET_META[curBlk.bucket]?.defaultStartMin;
  const pinnedStart = (typeof explicitStartMin === 'number' && Number.isInteger(explicitStartMin))
    ? clampInt(Math.round(explicitStartMin / 5) * 5, 0, 1435, getDefaultSketchStartMin(cut))
    : ((typeof bucketDefault === 'number' && Number.isInteger(bucketDefault))
        ? bucketDefault : (key === activeDateKey ? getDefaultSketchStartMin(cut) : 540));
  const ok = storage.mutateDay(key, (day) => {
    const pos = day.blocks.findIndex((b) => b.kind === 'focus' && b.id === blockId && b.state === 'bead');
    const blk = pos >= 0 ? day.blocks[pos] : undefined;
    if (!blk || blk.kind !== 'focus' || blk.state !== 'bead') return;
    const pinned: AnchoredFocusBlock = {
      ...blk,
      state: 'anchored',
      bucket: null,
      plannedStartMin: pinnedStart
    };
    day.blocks[pos] = pinned;
  }, { immediate: true });
  if (!ok) return false;
  if (key === activeDateKey) focusUi.daylineSelectedId = blockId;
  if (shellUi.activeView === 'plan') planUi.selectedBlockId = blockId;
  invalidateViews(key < activeDateKey ? ['focus', 'plan', 'insights'] : ['focus', 'plan']);
  showToast(`Pinned to ${formatPlannedStartLabel(pinnedStart, cut)}.`);
  return true;
}

export function removeRestBlock(dateKey: IsoDateKey | null | undefined, blockId: BlockId): boolean {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  const preBlocks = state.days[key]?.blocks;
  if (!preBlocks || !preBlocks.some((b) => b.id === blockId && b.kind === 'rest' && b.state === 'inscribed')) return false;
  const res = storage.mutateDayWith(key, (day) => {
    const pos = day.blocks.findIndex((b) => b.id === blockId && b.kind === 'rest' && b.state === 'inscribed');
    if (pos < 0) return false;
    day.blocks.splice(pos, 1);
    return true;
  }, { immediate: true });
  if (!res.mutated || !res.value) return false;
  if (focusUi.daylineSelectedId === blockId) focusUi.daylineSelectedId = null;
  if (planUi.selectedBlockId === blockId) planUi.selectedBlockId = null;
  invalidateViews(['focus', 'plan', 'insights']);
  showToast('Removed rest spacer.');
  return true;
}

export function saveDaylineSketch(): boolean {
  if (!ensureWritable()) return false;
  const key = getActiveDateKey();
  const editId = focusUi.daylineEditId;
  const isBead = focusUi.daylineDraftKind === 'bead';
  const rawBucket = bySelect('dl-bucket-select').value;
  const bucket: BlockBucket = isOneOf(BLOCK_BUCKETS, rawBucket) ? rawBucket : (focusUi.daylineDraftBucket || 'anytime');
  const res = upsertPlannedBlock({
    dateKey: key, kindMode: isBead ? 'bead' : 'anchored', bucket,
    startRaw: byInput('dl-start-time').value, durRaw: byInput('dl-duration-min').value,
    intentRaw: byInput('dl-intent-input').value, editId,
    startFocusId: 'dl-start-time', durFocusId: 'dl-duration-min'
  });
  if (!res) return false;
  resetFocusDaylineComposer();
  focusUi.daylineSelectedId = res.savedId;
  renderSessionLog();
  renderFloorAndStats();
  invalidateViews(['plan']);
  flushPendingRemoteSync();
  const startLbl = res.snappedStart !== null ? formatPlannedStartLabel(res.snappedStart) : '';
  showToast(res.isBead
    ? (editId ? `Updated unscheduled item (${getBucketLabel(res.bucket)}).` : `Added ${res.durMin}m unscheduled item (${getBucketLabel(res.bucket)}).`)
    : (editId ? `Updated planned block (${startLbl}).` : `Planned ${res.durMin}m at ${startLbl}.`));
  return true;
}

function updatePlannedBlockTiming(dateKey: IsoDateKey | null | undefined, blockId: BlockId, field: 'plannedMin' | 'plannedStartMin', rawVal: number): boolean {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  if (key === activeDateKey && isBlockLiveActive(blockId)) {
    showToast(field === 'plannedMin' ? 'Cannot resize a block while its timer is active.' : 'Cannot move a block while its timer is active.');
    return false;
  }
  let snapped: number | null = null;
  if (field === 'plannedMin') {
    snapped = clampInt(Math.round(Number(rawVal) / 5) * 5, 5, 180, null);
  } else {
    const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
    const numVal = Number(rawVal);
    if (!Number.isFinite(numVal)) return false;
    const minL = cut;
    const maxL = 1440 + cut - 5;
    const clampedL = clampInt(Math.round(numVal / 5) * 5, minL, maxL, null);
    snapped = clampedL === null ? null : fromLogicalDayMin(clampedL);
  }
  if (snapped === null) return false;
  const cleanVal = snapped;
  const preBlk = state.days[key]?.blocks?.find((b) => b.kind === 'focus' && b.id === blockId && b.state === 'anchored');
  if (!preBlk || preBlk.kind !== 'focus' || preBlk.state !== 'anchored') return false;
  if (field === 'plannedMin' ? preBlk.plannedMin === cleanVal : preBlk.plannedStartMin === cleanVal) return false;
  const res = storage.mutateDayWith(key, (day) => {
    const blk = day.blocks.find(
      (b): b is AnchoredFocusBlock => b.kind === 'focus' && b.id === blockId && b.state === 'anchored'
    );
    if (!blk) return false;
    if (field === 'plannedMin') {
      if (blk.plannedMin === cleanVal) return false;
      blk.plannedMin = cleanVal;
    } else {
      if (blk.plannedStartMin === cleanVal) return false;
      blk.plannedStartMin = cleanVal;
    }
    return true;
  }, { immediate: true });
  const changed = Boolean(res.mutated && res.value);
  if (changed && field === 'plannedMin' && key === activeDateKey && syncStagedPlannedBlockDuration(blockId, cleanVal)) {
    syncFocusIfActive(() => { renderStageChrome(); renderClockTick(); });
  }
  return changed;
}

export function movePlannedBlock(blockId: BlockId, newStartMin: number): boolean {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedStartMin', newStartMin)) return false;
  syncFocusIfActive(renderSessionLog);
  invalidateViews(['plan']);
  return true;
}

export function resizePlannedBlock(blockId: BlockId, newPlannedMin: number): boolean {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedMin', newPlannedMin)) return false;
  syncFocusIfActive(renderSessionLog);
  invalidateViews(['plan']);
  return true;
}

export function movePlanDateBlock(dateKey: IsoDateKey, blockId: BlockId, newStartMin: number): boolean {
  if (!updatePlannedBlockTiming(dateKey, blockId, 'plannedStartMin', newStartMin)) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  invalidateViews(key < activeDateKey ? ['plan', 'focus', 'insights'] : ['plan', 'focus']);
  return true;
}

export function resizePlanDateBlock(dateKey: IsoDateKey, blockId: BlockId, newPlannedMin: number): boolean {
  if (!updatePlannedBlockTiming(dateKey, blockId, 'plannedMin', newPlannedMin)) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  invalidateViews(key < activeDateKey ? ['plan', 'focus', 'insights'] : ['plan', 'focus']);
  return true;
}

export function nudgePlannedBlock(blockId: BlockId, deltaMin: number): boolean {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find(
    (b): b is AnchoredFocusBlock => b.kind === 'focus' && b.id === blockId && b.state === 'anchored'
  );
  if (!blk) return false;
  const logical = toLogicalDayMin(blk.plannedStartMin, state.config.dayCutoffMin);
  return movePlannedBlock(blockId, logical + Number(deltaMin || 0));
}

export function shiftPassedSketchForward(blockId: BlockId): boolean {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find(
    (b): b is AnchoredFocusBlock => b.kind === 'focus' && b.id === blockId && b.state === 'anchored'
  );
  if (!blk) return false;
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const maxL = 1440 + cut - 5;
  const nextSlot = Math.min(maxL, Math.ceil(getNowLocalMin(Date.now(), cut) / 5) * 5);
  const curLogical = toLogicalDayMin(blk.plannedStartMin, cut);
  const targetLogical = (curLogical >= nextSlot) ? Math.min(maxL, curLogical + 30) : nextSlot;
  const ok = movePlannedBlock(blockId, targetLogical);
  if (ok) showToast(`Shifted forward to ${formatLogicalClock(targetLogical, targetLogical >= 1440)}.`);
  return ok;
}

export function removePlannedBlock(blockId: BlockId): boolean {
  if (!ensureWritable()) return false;
  if (!deletePlannedBlock(getActiveDateKey(), blockId)) return false;
  renderSessionLog();
  invalidateViews(['plan']);
  showToast('Removed planned sketch.');
  return true;
}

export function loadPlannedBlockIntoFocus(blockId: BlockId, opts: { switchToFocus?: boolean } = {}): boolean {
  const key = getActiveDateKey();
  const blk = (state.days[key]?.blocks || []).find(
    (b): b is PlannedFocusBlock => b.kind === 'focus' && b.id === blockId && (b.state === 'anchored' || b.state === 'bead')
  );
  if (!blk || !ensureWritable()) return false;
  if (!isTimerIdle() || isRecoveryMode()) {
    showToast('Finish or reset the active timer before loading another planned block.');
    return false;
  }
  const rawGoal = blk.goalId ? findGoalById(blk.goalId) : null;
  const goal = (rawGoal && !isGoalTerminal(rawGoal)) ? rawGoal : getActiveGoal();
  const rawDom = blk.domainId ? findDomainById(goal.id, blk.domainId) : null;
  const dom = (rawDom && !rawDom.archived) ? rawDom : (getActiveDomains(goal)[0] || getActiveDomain());
  const prevGoalId = state.workspace.activeGoalContextId;
  const dirtyGoalIds: GoalId[] = [];
  const ok = storage.mutateWorkspace((draft) => {
    const mutGoal = findGoalById(goal.id, draft);
    if (mutGoal && mutGoal.status !== 'active') applyGoalActivationInState(draft, mutGoal, Date.now(), dirtyGoalIds);
    draft.workspace.activeGoalContextId = goal.id;
    draft.workspace.activeDomainId = dom.id;
    draft.local.posture = blk.posture === 'standing' ? 'standing' : 'seated';
    draft.local.intentText = String(blk.intent || '').slice(0, 100);
  }, { local: true, goalIds: dirtyGoalIds, immediate: goal.status !== 'active' });
  if (!ok) return false;
  stageTimerForBlock(blk.id, blk.plannedMin);
  const contextOrStatusChanged = dirtyGoalIds.length > 0 || prevGoalId !== goal.id;
  if (opts?.switchToFocus && shellUi.activeView !== 'focus') {
    flushPendingDayHeadline(true);
    invalidateViews(['focus']);
    setWorkspaceView('focus');
  } else if (shellUi.activeView === 'focus') {
    renderFocusWorkspace();
  } else {
    invalidateViews(['focus']);
  }
  renderNotesDrawer();
  if (contextOrStatusChanged) invalidateViews(['plan', 'insights']);
  showToast(`Loaded ${blk.plannedMin}m planned block into Focus.`);
  return true;
}
