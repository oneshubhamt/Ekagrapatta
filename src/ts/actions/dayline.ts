/* =========================================================================
 * 6D. DAYLINE SKETCHING, DRAG/RESIZE TIMING & FOCUS-LOADING ACTIONS
 * ========================================================================= */
import { BLOCK_BUCKETS, BLOCK_BUCKET_META, MAX_BLOCKS_PER_DAY } from '../core/constants';

import {
  formatMinAsClock,
  clampInt, formatLogicalClock, fromLogicalDayMin, isOneOf,
  isValidIsoDate, makeId, parseClockToMin, toLogicalDayMin
} from '../core/utils';

import { byIdOrNull, byInput, bySelect } from '../core/dom';

import { isGoalTerminal, sanitizeDayCutoff } from '../core/schema';

import { activeDateKey, findDomainById, findGoalById, state } from '../core/store';

import { getActiveDomain, getActiveDomains, getActiveGoal, getCurrentDayBucket } from '../core/selectors';

import { storage } from '../storage/engine';

import {
  focusUi,
  getActiveDateKey,
  openFocusDaylineComposerState,
  planUi,
  resetFocusDaylineComposer,
  setFocusUiState,
  setPlanUiState,
  shellUi,
  showToast
} from '../runtime/state';

import {
  clearStagedPlannedBlock, isBlockLiveActive, isRecoveryMode, isTimerIdle,
  getTimer, setTimerActiveBlock, stageTimerForBlock, syncStagedPlannedBlockDuration
} from '../timer/engine';

import {
  formatPlannedStartLabel, getBucketLabel, getDefaultSketchStartMin,
  getNowLocalMin, renderDaylineComposer, renderTodayDayline
} from '../views/dayline';

import {
  renderClockTick,
  renderSessionLog
} from '../views/focus';
import { getPlanSelectedKey } from '../views/plan-views';

import { renderPlanEditors } from '../views/plan-sheet';

import {
  batchUiUpdates,
  setWorkspaceView
} from '../views/shell';
import { ensureWritable, flushPendingDayHeadline, flushPendingRemoteSync } from './focus';

import { applyGoalActivationInState } from './goals';

import type {
  AnchoredFocusBlock,
  BeadFocusBlock,
  BlockBucket,
  BlockId,
  EagerDomHtmlId,
  GoalId,
  IsoDateKey,
  PlannedFocusBlock
} from '../types/index';


interface UpsertPlannedBlockInput {
  dateKey: IsoDateKey;
  kindMode?: 'anchored' | 'bead';
  bucket?: BlockBucket;
  startRaw: string;
  durRaw: string | number;
  intentRaw: string;
  editId?: BlockId | null;
  startFocusId?: EagerDomHtmlId | null;
  durFocusId?: EagerDomHtmlId | null;
}

interface UpsertPlannedBlockResult {
  savedId: BlockId;
  isBead: boolean;
  bucket: BlockBucket | null;
  snappedStart: number | null;
  durMin: number;
}

export function setDaylineMode(nextMode: 'stream' | 'list'): boolean {
  const clean: 'stream' | 'list' = nextMode === 'list' ? 'list' : 'stream';
  if (focusUi.daylineMode === clean) return false;
  setFocusUiState({ daylineMode: clean });
  resetFocusDaylineComposer();
  renderSessionLog();
  return true;
}

export function setDaylineComposerKind(kind: 'anchored' | 'bead'): boolean {
  const clean: 'anchored' | 'bead' = kind === 'bead' ? 'bead' : 'anchored';
  if (focusUi.daylineDraftKind === clean) return false;
  setFocusUiState({
    daylineDraftKind: clean,
    ...(clean === 'bead' && !isOneOf(BLOCK_BUCKETS, focusUi.daylineDraftBucket)
      ? { daylineDraftBucket: getCurrentDayBucket(Date.now(), state.config.dayCutoffMin) }
      : {})
  });
  renderDaylineComposer();
  return true;
}

export function setPlanSketchKind(kind: 'anchored' | 'bead'): boolean {
  const clean: 'anchored' | 'bead' = kind === 'bead' ? 'bead' : 'anchored';
  if (planUi.sketchDraftKind === clean) return false;
  setPlanUiState({
    sketchDraftKind: clean,
    ...(clean === 'bead' && !isOneOf(BLOCK_BUCKETS, planUi.sketchDraftBucket) ? { sketchDraftBucket: 'anytime' } : {})
  });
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
    openFocusDaylineComposerState({
      editId: blk.id,
      kind: blk.state === 'bead' ? 'bead' : 'anchored',
      bucket: isOneOf(BLOCK_BUCKETS, blk.bucket) ? blk.bucket : getCurrentDayBucket(Date.now(), state.config.dayCutoffMin)
    });
    const editStartMin = blk.state === 'anchored' ? blk.plannedStartMin : getDefaultSketchStartMin();
    const editDurMin = clampInt(blk.plannedMin, 5, 180, 25);
    byInput('dl-start-time').value = formatMinAsClock(editStartMin);
    byInput('dl-duration-min').value = String(editDurMin);
    byInput('dl-intent-input').value = blk.intent || '';
    renderSessionLog();
    byIdOrNull(blk.state === 'bead' ? 'dl-bucket-select' : 'dl-start-time')?.focus();
    return true;
  }
  const fallbackStart = getDefaultSketchStartMin();
  openFocusDaylineComposerState({
    editId: null,
    kind: initialKind === 'bead' ? 'bead' : 'anchored',
    bucket: getCurrentDayBucket(Date.now(), state.config.dayCutoffMin)
  });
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
  const savedId = batchUiUpdates(() => {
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
    const id = res.mutated ? res.value : null;
    if (id && editId && dateKey === activeDateKey && isTimerIdle() && !isRecoveryMode() && getTimer().activeBlockId === id) {
      syncStagedPlannedBlockDuration(id, durMin);
      if (state.local.intentText !== intent) {
        storage.mutateLocal((draft) => { draft.local.intentText = intent; });
      }
    }
    return id;
  });
  return savedId ? { savedId, isBead, bucket: cleanBucket, snappedStart, durMin } : null;
}

export function deletePlannedBlock(dateKey: IsoDateKey, blockId: BlockId): boolean {
  if (dateKey === activeDateKey && isBlockLiveActive(blockId)) {
    showToast('Finish or reset the active timer before removing this block.');
    return false;
  }
  const preBlocks = state.days[dateKey]?.blocks;
  if (!preBlocks || !preBlocks.some((b) => b.id === blockId && (b.state === 'anchored' || b.state === 'bead'))) return false;
  let clearedStaged = false;
  const ok = batchUiUpdates(() => {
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
        clearedStaged = true;
      } else {
        setTimerActiveBlock(null);
      }
    }
    if (focusUi.daylineSelectedId === blockId) setFocusUiState({ daylineSelectedId: null });
    if (focusUi.daylineEditId === blockId) resetFocusDaylineComposer();
    if (planUi.selectedBlockId === blockId) setPlanUiState({ selectedBlockId: null });
    return true;
  });
  if (!ok) return false;
  if (clearedStaged && shellUi.activeView === 'focus') renderClockTick();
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
  const ok = batchUiUpdates(() => {
    const mutated = storage.mutateDay(key, (day) => {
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
    if (!mutated) return false;
    if (key === activeDateKey) setFocusUiState({ daylineSelectedId: blockId });
    if (shellUi.activeView === 'plan') setPlanUiState({ selectedBlockId: blockId });
    return true;
  });
  if (!ok) return false;
  showToast(`Pinned to ${formatPlannedStartLabel(pinnedStart, cut)}.`);
  return true;
}

export function removeRestBlock(dateKey: IsoDateKey | null | undefined, blockId: BlockId): boolean {
  if (!ensureWritable()) return false;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  const preBlocks = state.days[key]?.blocks;
  if (!preBlocks || !preBlocks.some((b) => b.id === blockId && b.kind === 'rest' && b.state === 'inscribed')) return false;
  const removed = batchUiUpdates(() => {
    const res = storage.mutateDayWith(key, (day) => {
      const pos = day.blocks.findIndex((b) => b.id === blockId && b.kind === 'rest' && b.state === 'inscribed');
      if (pos < 0) return false;
      day.blocks.splice(pos, 1);
      return true;
    }, { immediate: true });
    if (!res.mutated || !res.value) return false;
    if (focusUi.daylineSelectedId === blockId) setFocusUiState({ daylineSelectedId: null });
    if (planUi.selectedBlockId === blockId) setPlanUiState({ selectedBlockId: null });
    return true;
  });
  if (!removed) return false;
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
  const res = batchUiUpdates(() => {
    const out = upsertPlannedBlock({
      dateKey: key, kindMode: isBead ? 'bead' : 'anchored', bucket,
      startRaw: byInput('dl-start-time').value, durRaw: byInput('dl-duration-min').value,
      intentRaw: byInput('dl-intent-input').value, editId,
      startFocusId: 'dl-start-time', durFocusId: 'dl-duration-min'
    });
    if (!out) return null;
    resetFocusDaylineComposer();
    setFocusUiState({ daylineSelectedId: out.savedId });
    return out;
  });
  if (!res) return false;
  flushPendingRemoteSync();
  const startLbl = res.snappedStart !== null ? formatPlannedStartLabel(res.snappedStart) : '';
  showToast(res.isBead
    ? (editId ? `Updated unscheduled item (${getBucketLabel(res.bucket)}).` : `Added ${res.durMin}m unscheduled item (${getBucketLabel(res.bucket)}).`)
    : (editId ? `Updated planned block (${startLbl}).` : `Planned ${res.durMin}m at ${startLbl}.`));
  return true;
}

function updatePlannedBlockTiming(dateKey: IsoDateKey, blockId: BlockId, field: 'plannedMin' | 'plannedStartMin', rawVal: number): boolean {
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
  let syncedStaged = false;
  const changed = batchUiUpdates(() => {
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
    if (!res.mutated || !res.value) return false;
    if (field === 'plannedMin' && key === activeDateKey) {
      syncedStaged = syncStagedPlannedBlockDuration(blockId, cleanVal);
    }
    return true;
  });
  if (changed && syncedStaged && shellUi.activeView === 'focus') renderClockTick();
  return changed;
}

export function movePlannedBlock(blockId: BlockId, newStartMin: number): boolean {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedStartMin', newStartMin)) return false;
  return true;
}

export function resizePlannedBlock(blockId: BlockId, newPlannedMin: number): boolean {
  if (!updatePlannedBlockTiming(getActiveDateKey(), blockId, 'plannedMin', newPlannedMin)) return false;
  return true;
}

export function movePlanDateBlock(dateKey: IsoDateKey, blockId: BlockId, newStartMin: number): boolean {
  return updatePlannedBlockTiming(dateKey, blockId, 'plannedStartMin', newStartMin);
}

export function resizePlanDateBlock(dateKey: IsoDateKey, blockId: BlockId, newPlannedMin: number): boolean {
  return updatePlannedBlockTiming(dateKey, blockId, 'plannedMin', newPlannedMin);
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
  const dirtyGoalIds: GoalId[] = [];
  const willSwitchToFocus = Boolean(opts?.switchToFocus && shellUi.activeView !== 'focus');
  if (willSwitchToFocus) flushPendingDayHeadline(true);
  const ok = batchUiUpdates(() => {
    const mutated = storage.mutateWorkspace((draft) => {
      const mutGoal = findGoalById(goal.id, draft);
      if (mutGoal && mutGoal.status !== 'active') applyGoalActivationInState(draft, mutGoal, Date.now(), dirtyGoalIds);
      draft.workspace.activeGoalContextId = goal.id;
      draft.workspace.activeDomainId = dom.id;
      draft.local.posture = blk.posture === 'standing' ? 'standing' : 'seated';
      draft.local.intentText = String(blk.intent || '').slice(0, 100);
    }, { local: true, goalIds: dirtyGoalIds, immediate: goal.status !== 'active' });
    if (!mutated) return false;
    stageTimerForBlock(blk.id, blk.plannedMin);
    if (willSwitchToFocus) setWorkspaceView('focus');
    return true;
  });
  if (!ok) return false;
  if (!willSwitchToFocus && shellUi.activeView === 'focus') renderClockTick();
  showToast(`Loaded ${blk.plannedMin}m planned block into Focus.`);
  return true;
}
