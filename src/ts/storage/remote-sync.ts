/* =========================================================================
 * 3C-4. MULTI-TAB REMOTE SYNC & READ-ONLY SNAPSHOT COORDINATOR (DOM-FREE)
 * ========================================================================= */
import {
  SCHEMA_VERSION,
  STARTER_GOALS
} from '../core/constants';

import {
  isValidIsoDate,
  parseEntityId
} from '../core/utils';

import {
  cloneGoals,
  normalizeGoalActiveInvariants,
  sanitizeCalendarEvent,
  sanitizeConfigMeta,
  sanitizeDay,
  sanitizeDevicePrefs,
  sanitizeGoal,
  sanitizeLocalMeta,
  sanitizeState,
  sanitizeWorkspaceMeta
} from '../core/schema';

import {
  getMutableState,
  setState
} from '../core/store';

import { getActiveDomain } from '../core/selectors';

import { recordDiagnostic } from './diagnostics';
import {
  extractDevicePrefs,
  extractMetaLocal,
  readDevicePrefs
} from './idb';

import type {
  GoalId,
  IdbCoreSnapshot,
  IdbKeyPatch,
  IdbTransport,
  IsoDateKey,
  NoteKey,
  RemoteSyncContext,
  RemoteSyncCoordinator,
  RemoteSyncOutcome,
  StoreRevName,
  SyncChangedSummary,
  SyncHint,
  WorkspaceState
} from '../types/index';

export const ALL_STORE_REVS: readonly StoreRevName[] = ['days', 'goals', 'calendar', 'config', 'workspace', 'device', 'local'];

function emptyRecord(): Record<string, unknown> {
  return {};
}

export function applyRemoteTargetedPatch(
  curState: WorkspaceState,
  patch: IdbKeyPatch,
  ch: SyncChangedSummary,
  metaSeq: number,
  revs: Record<StoreRevName, number>,
  applyNotePatch: (notes: Array<[NoteKey, unknown]>) => void
): { delDays: IsoDateKey[] } {
  curState.clock.seq = metaSeq;
  curState.clock.updatedAt = Math.max(curState.clock.updatedAt, Number(patch.clock?.['updatedAt']) || 0);
  curState.clock.notesUpdatedAt = Math.max(curState.clock.notesUpdatedAt, Number(patch.clock?.['notesUpdatedAt']) || 0);

  if (patch.config) {
    curState.config = sanitizeConfigMeta(patch.config);
    revs.config += 1;
  }

  const delGoals = new Set<string>(Array.isArray(ch.deletedGoals) ? ch.deletedGoals : []);
  const goalsTouched = delGoals.size > 0 || patch.goals.length > 0;
  if (goalsTouched) {
    const nextGoals = delGoals.size > 0
      ? curState.goals.filter((g) => !delGoals.has(g.id))
      : curState.goals.slice();
    const seenDomIds = new Set<string>();
    const patchedIds = new Set<string>(patch.goals.map(([id]) => id));
    for (const g of nextGoals) {
      if (!patchedIds.has(g.id)) g.domains.forEach((d) => seenDomIds.add(d.id));
    }
    for (const [id, rec] of patch.goals) {
      const idx = nextGoals.findIndex((g) => g.id === id);
      if (rec) {
        const cleanG = sanitizeGoal(rec, idx >= 0 ? idx : nextGoals.length, null, seenDomIds);
        if (cleanG) {
          if (idx >= 0) nextGoals[idx] = cleanG;
          else nextGoals.push(cleanG);
        }
      } else if (idx >= 0) {
        nextGoals.splice(idx, 1);
      }
    }
    const patchCtx: GoalId | null = parseEntityId<GoalId>(patch.workspace?.['activeGoalContextId']);
    const prefCtx: GoalId | null = patchCtx ?? curState.workspace.activeGoalContextId;
    const norm = normalizeGoalActiveInvariants(nextGoals.length > 0 ? nextGoals : cloneGoals(STARTER_GOALS), prefCtx);
    curState.goals = norm.goals;
    curState.workspace.activeGoalContextId = norm.activeGoalContextId;
    revs.goals += 1;
  }

  if (patch.workspace || goalsTouched) {
    const wsRaw = patch.workspace || curState.workspace;
    curState.workspace = sanitizeWorkspaceMeta(wsRaw, curState.goals);
    revs.workspace += 1;
  }

  if (patch.local || patch.config) {
    const locRaw = patch.local || curState.local;
    const defPos = getActiveDomain(curState)?.defaultPosture || 'seated';
    curState.local = sanitizeLocalMeta(locRaw, curState.config.restActivities, defPos);
    if (patch.local) revs.local += 1;
  }

  const delDays = Array.isArray(ch.deletedDays) ? ch.deletedDays : [];
  for (const k of delDays) delete curState.days[k];
  for (const [k, rec] of patch.days) {
    if (rec && isValidIsoDate(k)) curState.days[k] = sanitizeDay(rec);
    else delete curState.days[k];
  }
  if (delDays.length > 0 || patch.days.length > 0) revs.days += 1;

  const delCal = Array.isArray(ch.deletedCalendar) ? ch.deletedCalendar : [];
  for (const id of delCal) delete curState.calendar[id];
  for (const [id, rec] of patch.calendar) {
    const cleanEvt = rec ? sanitizeCalendarEvent(rec) : null;
    if (cleanEvt) curState.calendar[cleanEvt.id] = cleanEvt;
    else delete curState.calendar[id];
  }
  if (delCal.length > 0 || patch.calendar.length > 0) revs.calendar += 1;

  applyNotePatch(patch.notes);
  return { delDays };
}

export function assembleSnapshotRaw(snap: IdbCoreSnapshot, devicePrefs: unknown): Record<string, unknown> {
  return {
    clock: snap.clock || null,
    config: snap.config || null,
    workspace: snap.workspace || null,
    local: snap.local || null,
    device: devicePrefs || null,
    goals: snap.goals,
    days: snap.days,
    calendar: snap.calendar || {}
  };
}

export function applyRemoteFullReload(
  curState: WorkspaceState,
  snap: IdbCoreSnapshot,
  isReplaceAllHint: boolean,
  notesChanged: boolean
): { next: WorkspaceState; notesTsNewer: boolean } | null {
  const localDev = sanitizeDevicePrefs(readDevicePrefs(), extractDevicePrefs(curState));
  const prevDevJson = JSON.stringify(extractDevicePrefs(curState));
  const prevLocalJson = JSON.stringify(extractMetaLocal(curState));
  const next = sanitizeState(assembleSnapshotRaw(snap, localDev));
  const deviceChanged = JSON.stringify(extractDevicePrefs(next)) !== prevDevJson;
  const localChanged = JSON.stringify(extractMetaLocal(next)) !== prevLocalJson;
  const seqNewer = next.clock.seq > curState.clock.seq || next.clock.updatedAt > curState.clock.updatedAt;
  const notesTsNewer = next.clock.notesUpdatedAt > curState.clock.notesUpdatedAt;
  if (!isReplaceAllHint && !seqNewer && !notesTsNewer && !notesChanged && !deviceChanged && !localChanged) return null;
  return { next, notesTsNewer };
}

export function createRemoteSyncCoordinator(ctx: RemoteSyncContext): RemoteSyncCoordinator {
  const readMutableState = ctx.store?.getMutableState ?? getMutableState;
  const writeState = ctx.store?.setState ?? setState;
  const runWithConn = <T>(
    fn: (conn: IDBDatabase) => Promise<T>,
    initialDb: IDBDatabase | null,
    tr: IdbTransport
  ): Promise<{ conn: IDBDatabase; value: T }> =>
    tr.runWithDbRetry(async (conn) => ({ conn, value: await fn(conn) }), initialDb);

  function enterReadOnlyFromSnapshot(opened: IDBDatabase | null, snap: IdbCoreSnapshot, loadedNotes: Record<string, unknown> = {}): void {
    ctx.getTransport().closeDbSafe(opened);
    const localDev = sanitizeDevicePrefs(readDevicePrefs(), extractDevicePrefs(readMutableState()));
    writeState(sanitizeState(assembleSnapshotRaw(snap, localDev)));
    ctx.bumpAllRevs(true);
    ctx.setMode('readonly');
    ctx.setHydrated(true);
    ctx.daysHydrator.reset(true);
    ctx.getNotesApi().reset(loadedNotes, true);
    ctx.flushCtrl.clearPendingAndTimers();
    const dbVer = typeof snap.clock?.['version'] === 'number' ? snap.clock['version'] : '?';
    ctx.setStatus(`Storage: Read-Only (DB v${dbVer} > app v${SCHEMA_VERSION})`, true);
    ctx.emitNotice('Newer database version detected — opened read-only to protect your data.');
  }

  async function enterReadOnlyFromCoreSnapshot(
    opened: IDBDatabase | null,
    snap: IdbCoreSnapshot,
    epoch: number,
    opTransport: IdbTransport
  ): Promise<void> {
    if (opened && snap.windowedDays && snap.daysCutoff) {
      const olderDays = await opTransport.readOlderDaysIdb(opened, snap.daysCutoff).catch(emptyRecord);
      if (epoch !== ctx.getScopeEpoch()) { opTransport.closeDbSafe(opened); return; }
      snap.days = { ...olderDays, ...snap.days };
    }
    const roNotes = opened
      ? await opTransport.readNotesIdb(opened).catch(emptyRecord)
      : {};
    if (epoch !== ctx.getScopeEpoch()) { opTransport.closeDbSafe(opened); return; }
    enterReadOnlyFromSnapshot(opened, snap, roNotes);
  }

  function isBlocked(hint: SyncHint | null = null): boolean {
    if (!ctx.isHydrated() || ctx.getMode() !== 'idb' || hint?.kind === 'device') return false;
    if (hint?.kind === 'local') return ctx.flushCtrl.isLocalBusyOrPending();
    return ctx.flushCtrl.isAnyBusyOrDirty();
  }

  async function syncFromRemoteUnlocked(
    hint: SyncHint | null,
    epoch: number,
    opTransport: IdbTransport
  ): Promise<RemoteSyncOutcome> {
    const unchanged: RemoteSyncOutcome = { updated: false, replaced: null };
    const changed: RemoteSyncOutcome = { updated: true, replaced: null };
    if (epoch !== ctx.getScopeEpoch() || !ctx.isHydrated() || ctx.getMode() === 'readonly') return unchanged;
    if (hint?.kind === 'device') {
      const dev = readDevicePrefs();
      if (!dev) return unchanged;
      readMutableState().device = sanitizeDevicePrefs(dev, readMutableState().device);
      ctx.revs.device += 1;
      ctx.emitSliceChange(['device'], 'remote');
      return changed;
    }
    if (hint?.kind === 'local') {
      if (ctx.getMode() !== 'idb' || isBlocked(hint)) return unchanged;
      try {
        const rawLocal = await opTransport.runWithDbRetry((conn) => opTransport.readLocalMetaIdb(conn));
        if (epoch !== ctx.getScopeEpoch() || !rawLocal) return unchanged;
        const prevJson = JSON.stringify(extractMetaLocal(readMutableState()));
        const defPos = getActiveDomain(readMutableState())?.defaultPosture || 'seated';
        readMutableState().local = sanitizeLocalMeta(rawLocal, readMutableState().config.restActivities, defPos);
        return JSON.stringify(extractMetaLocal(readMutableState())) !== prevJson ? changed : unchanged;
      } catch (_err) {
        return unchanged;
      }
    }
    if (ctx.getMode() !== 'idb' || isBlocked(hint)) return unchanged;
    try {
      let opened: IDBDatabase | null = null;
      const ch = hint?.changed;
      const isNotesHint = hint?.kind === 'notes';
      const hintSeq = typeof hint?.seq === 'number' && Number.isInteger(hint.seq) ? hint.seq : null;
      const hintPrevSeq = typeof hint?.prevSeq === 'number' && Number.isInteger(hint.prevSeq) ? hint.prevSeq : null;
      const canUseTargeted = Boolean(
        hint && ch && !ch.replaceAll && (
          isNotesHint
            ? hintSeq !== null && hintSeq === readMutableState().clock.seq
            : hintSeq !== null && hintPrevSeq !== null && hintPrevSeq <= readMutableState().clock.seq
        )
      );

      if (canUseTargeted && hint && ch) {
        const patchRes = await runWithConn((c) => opTransport.readIdbKeys(c, ch, ctx.getNotesApi().isIndexHydrated()), null, opTransport);
        opened = patchRes.conn;
        if (epoch !== ctx.getScopeEpoch()) { opTransport.closeDbSafe(opened); return unchanged; }
        const patch = patchRes.value;
        if (!patch.clock) return unchanged;
        if (typeof patch.clock['version'] === 'number' && patch.clock['version'] > SCHEMA_VERSION) {
          const fullRes = await runWithConn((c) => opTransport.readIdbCore(c), opened, opTransport);
          opened = fullRes.conn;
          if (epoch !== ctx.getScopeEpoch()) { opTransport.closeDbSafe(opened); return unchanged; }
          let roNotes: Record<string, unknown> = {};
          try {
            const notesRes = await runWithConn((c) => opTransport.readNotesIdb(c), opened, opTransport);
            opened = notesRes.conn;
            roNotes = notesRes.value;
          } catch (_err) {
            roNotes = emptyRecord();
          }
          if (epoch !== ctx.getScopeEpoch()) { opTransport.closeDbSafe(opened); return unchanged; }
          enterReadOnlyFromSnapshot(opened, fullRes.value, roNotes);
          return changed;
        }
        if (patch.clock['version'] !== SCHEMA_VERSION) return unchanged;

        const metaSeq = Number(patch.clock['seq']) || 0;
        const contiguous = isNotesHint
          ? metaSeq === readMutableState().clock.seq
          : (hintSeq !== null && hintPrevSeq !== null && metaSeq === hintSeq && hintPrevSeq <= readMutableState().clock.seq);

        if (contiguous) {
          const seqNewer = metaSeq > readMutableState().clock.seq || (Number(patch.clock['updatedAt']) || 0) > readMutableState().clock.updatedAt;
          const notesTsNewer = (Number(patch.clock['notesUpdatedAt']) || 0) > readMutableState().clock.notesUpdatedAt;
          const notesTouched = patch.notes.length > 0;
          if (!seqNewer && !notesTsNewer && !notesTouched) return unchanged;

          const prevRevs = { ...ctx.revs };
          const { delDays } = applyRemoteTargetedPatch(
            readMutableState(), patch, ch, metaSeq, ctx.revs, (notes) => ctx.getNotesInt().applyRemoteNotePatch(notes)
          );
          const touchedSlices = ALL_STORE_REVS.filter((k) => ctx.revs[k] !== prevRevs[k]);
          if (touchedSlices.length > 0) ctx.emitSliceChange(touchedSlices, 'remote');

          const activeCutoff = ctx.daysHydrator.getCutoff();
          if (!ctx.daysHydrator.isAllHydrated() && activeCutoff && ctx.daysHydrator.hasInFlight()) {
            const touchedOlder = delDays.some((k) => k < activeCutoff)
              || patch.days.some(([k]) => k < activeCutoff);
            if (touchedOlder) {
              const wasUrgent = ctx.daysHydrator.isUrgent();
              ctx.daysHydrator.reset(false, activeCutoff);
              void ctx.daysHydrator.ensureAllDaysHydrated({ urgent: wasUrgent });
            }
          }

          ctx.setLastBroadcastSeq(readMutableState().clock.seq);
          return changed;
        }
      }

      const isReplaceAllHint = Boolean(hint?.changed?.replaceAll);
      const forceFullDays = Boolean(ctx.daysHydrator.isAllHydrated() || isReplaceAllHint || ctx.daysHydrator.hasInFlight());
      const snapRes = await runWithConn(
        (c) => opTransport.readIdbCore(c, forceFullDays ? null : ctx.daysHydrator.getCutoff()),
        opened,
        opTransport
      );
      opened = snapRes.conn;
      if (epoch !== ctx.getScopeEpoch()) { opTransport.closeDbSafe(opened); return unchanged; }
      const snap = snapRes.value;
      if (!snap.clock) return unchanged;
      if (typeof snap.clock['version'] === 'number' && snap.clock['version'] > SCHEMA_VERSION) {
        await enterReadOnlyFromCoreSnapshot(opened, snap, epoch, opTransport);
        return epoch === ctx.getScopeEpoch() ? changed : unchanged;
      }
      if (snap.clock['version'] !== SCHEMA_VERSION) return unchanged;
      const notesChanged = await ctx.getNotesInt().reconcileRemoteFullNotes(opened);
      if (epoch !== ctx.getScopeEpoch()) { opTransport.closeDbSafe(opened); return unchanged; }
      const reloaded = applyRemoteFullReload(readMutableState(), snap, isReplaceAllHint, notesChanged);
      if (!reloaded) return unchanged;
      const nextAllDays = forceFullDays || !snap.windowedDays;
      const nextCutoff = nextAllDays ? null : (snap.daysCutoff || ctx.daysHydrator.getCutoff());
      ctx.daysHydrator.reset(nextAllDays, nextCutoff);
      writeState(reloaded.next);
      ctx.bumpAllRevs(true);
      ctx.emitSliceChange(ALL_STORE_REVS, 'remote');
      ctx.setLastBroadcastSeq(readMutableState().clock.seq);
      return {
        updated: true,
        replaced: {
          source: isReplaceAllHint ? 'remote-replaceAll' : 'remote-full',
          committed: true,
          hasNotes: Boolean(notesChanged || reloaded.notesTsNewer)
        }
      };
    } catch (err) {
      if (epoch === ctx.getScopeEpoch()) recordDiagnostic('storage', 'remote-sync-failed', err);
      return unchanged;
    }
  }

  async function syncFromRemote(hint: SyncHint | null = null): Promise<boolean> {
    const epoch = ctx.getScopeEpoch();
    const opTransport = ctx.getTransport();
    const outcome = await opTransport.withStorageLock(() => syncFromRemoteUnlocked(hint, epoch, opTransport));
    if (epoch !== ctx.getScopeEpoch()) return false;
    if (outcome.updated && outcome.replaced) ctx.emitWorkspaceReplaced(outcome.replaced);
    return outcome.updated;
  }

  return {
    isBlocked,
    enterReadOnlyFromSnapshot,
    enterReadOnlyFromCoreSnapshot,
    syncFromRemote
  };
}
