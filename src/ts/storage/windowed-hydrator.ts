/* =========================================================================
 * 3C-3. WINDOWED OLDER-DAYS BACKGROUND HYDRATOR (DOM-FREE)
 * ========================================================================= */
import { OLDER_DAYS_CHUNK_SIZE } from '../core/constants';

import { isValidIsoDate } from '../core/utils';

import { sanitizeDay } from '../core/schema';

import { getMutableState } from '../core/store';

import { recordDiagnostic } from './diagnostics';

import type {
  DayRecord,
  IsoDateKey,
  WindowedDaysContext,
  WindowedDaysHydrator
} from '../types/index';

export async function hydrateOlderDaysLoop(
  olderRaw: Record<string, unknown>,
  cutoff: IsoDateKey,
  isStale: () => boolean,
  isUrgent: () => boolean,
  yieldSlice: () => Promise<void>
): Promise<Array<[IsoDateKey, DayRecord]> | null> {
  const entries = Object.entries(olderRaw);
  const sanitized: Array<[IsoDateKey, DayRecord]> = [];
  for (let i = 0; i < entries.length; i += OLDER_DAYS_CHUNK_SIZE) {
    if (isStale()) return null;
    const end = Math.min(entries.length, i + OLDER_DAYS_CHUNK_SIZE);
    for (let j = i; j < end; j += 1) {
      const pair = entries[j];
      if (!pair) continue;
      const [k, raw] = pair;
      if (!isValidIsoDate(k) || k >= cutoff) continue;
      sanitized.push([k, sanitizeDay(raw)]);
    }
    if (!isUrgent() && end < entries.length) {
      await yieldSlice();
    }
  }
  return isStale() ? null : sanitized;
}

export function createWindowedDaysHydrator(ctx: WindowedDaysContext): WindowedDaysHydrator {
  const readMutableState = ctx.store?.getMutableState ?? getMutableState;
  let allDaysHydrated = true;
  let daysWindowCutoff: IsoDateKey | null = null;
  let olderDaysPromise: Promise<boolean> | null = null;
  let daysHydrateEpoch = 0;
  let olderDaysUrgent = false;
  let wakeBackgroundSlice: (() => void) | null = null;
  let cancelDeferredNotesKick: (() => void) | null = null;
  let onAllDaysHydrated: ((addedCount: number) => void) | null = null;

  function clearDeferredNotesKick(): void {
    if (cancelDeferredNotesKick) {
      const cancel = cancelDeferredNotesKick;
      cancelDeferredNotesKick = null;
      cancel();
    }
  }

  function reset(markHydrated = true, cutoff: IsoDateKey | null = null): void {
    daysHydrateEpoch += 1;
    allDaysHydrated = Boolean(markHydrated);
    daysWindowCutoff = allDaysHydrated ? null : cutoff;
    olderDaysPromise = null;
    olderDaysUrgent = false;
    clearDeferredNotesKick();
    if (wakeBackgroundSlice) {
      const wake = wakeBackgroundSlice;
      wakeBackgroundSlice = null;
      wake();
    }
  }

  function yieldBackgroundSlice(): Promise<void> {
    if (olderDaysUrgent) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      let idleHandle: number | null = null;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const useIdle = typeof requestIdleCallback === 'function';
      const done = (): void => {
        if (settled) return;
        settled = true;
        if (wakeBackgroundSlice === wake) wakeBackgroundSlice = null;
        resolve();
      };
      const wake = (): void => {
        if (settled) return;
        if (idleHandle !== null && typeof cancelIdleCallback === 'function') {
          cancelIdleCallback(idleHandle);
          idleHandle = null;
        }
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        done();
      };
      wakeBackgroundSlice = wake;
      if (useIdle) idleHandle = requestIdleCallback(done, { timeout: 500 });
      else timeoutHandle = setTimeout(done, 0);
    });
  }

  async function hydrateOlderDays(): Promise<boolean> {
    const curMode = ctx.getMode();
    if (allDaysHydrated || curMode !== 'idb' || !daysWindowCutoff) {
      if (curMode !== 'init') { allDaysHydrated = true; daysWindowCutoff = null; }
      return true;
    }
    const cutoff = daysWindowCutoff;
    const startEpoch = daysHydrateEpoch;
    const startScopeEpoch = ctx.getScopeEpoch();
    const opTransport = ctx.getTransport();
    const isStale = (): boolean =>
      startScopeEpoch !== ctx.getScopeEpoch() || startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff;
    let olderRaw: Record<string, unknown> | null;
    try {
      olderRaw = await opTransport.withStorageLock(async () => {
        if (isStale()) return null;
        return opTransport.runWithDbRetry((conn) => opTransport.readOlderDaysIdb(conn, cutoff));
      });
    } catch (err) {
      recordDiagnostic('storage', 'hydrate-older-days', err);
      return false;
    }
    if (olderRaw === null || isStale()) return Boolean(allDaysHydrated);

    const sanitized = await hydrateOlderDaysLoop(olderRaw, cutoff, isStale, () => olderDaysUrgent, yieldBackgroundSlice);
    if (!sanitized) return Boolean(allDaysHydrated);
    let addedCount = 0;
    for (const [k, cleanDay] of sanitized) {
      if (readMutableState().days[k] || ctx.isDayDirty(k)) continue;
      readMutableState().days[k] = cleanDay;
      addedCount += 1;
    }
    if (addedCount > 0) ctx.onOlderDaysMerged();
    allDaysHydrated = true;
    daysWindowCutoff = null;
    olderDaysUrgent = false;
    if (onAllDaysHydrated) onAllDaysHydrated(addedCount);
    return true;
  }

  function ensureAllDaysHydrated(opts: { urgent?: boolean } = {}): Promise<boolean> {
    const urgent = opts?.urgent !== false;
    if (urgent) {
      olderDaysUrgent = true;
      if (wakeBackgroundSlice) {
        const wake = wakeBackgroundSlice;
        wakeBackgroundSlice = null;
        wake();
      }
    }
    const curMode = ctx.getMode();
    if (allDaysHydrated || curMode !== 'idb' || !daysWindowCutoff) {
      if (curMode !== 'init') { allDaysHydrated = true; daysWindowCutoff = null; }
      return Promise.resolve(true);
    }
    if (!olderDaysPromise) {
      olderDaysUrgent = urgent;
      const runPromise = hydrateOlderDays().finally(() => {
        if (olderDaysPromise === runPromise) {
          olderDaysPromise = null;
          olderDaysUrgent = false;
        }
      });
      olderDaysPromise = runPromise;
    }
    return olderDaysPromise;
  }

  function scheduleDeferredHydration(): void {
    if (ctx.getMode() !== 'idb') return;
    const notesApi = ctx.getNotesApi();
    if (notesApi.isIndexHydrated()) return;
    clearDeferredNotesKick();
    const startEpoch = daysHydrateEpoch;
    const startScopeEpoch = ctx.getScopeEpoch();
    const startTransport = ctx.getTransport();
    const kickNotes = (): void => {
      cancelDeferredNotesKick = null;
      if (ctx.getMode() !== 'idb' || daysHydrateEpoch !== startEpoch
        || ctx.getScopeEpoch() !== startScopeEpoch || ctx.getTransport() !== startTransport) return;
      if (!notesApi.isIndexHydrated()) void notesApi.ensureIndex();
    };
    if (typeof requestIdleCallback === 'function') {
      const idleId = requestIdleCallback(kickNotes, { timeout: 600 });
      cancelDeferredNotesKick = () => {
        if (typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId);
      };
    } else {
      const timerId = setTimeout(kickNotes, 40);
      cancelDeferredNotesKick = () => { clearTimeout(timerId); };
    }
  }

  return {
    isAllHydrated: () => allDaysHydrated,
    getCutoff: () => daysWindowCutoff,
    hasInFlight: () => Boolean(olderDaysPromise),
    isUrgent: () => olderDaysUrgent,
    reset,
    ensureAllDaysHydrated,
    scheduleDeferredHydration,
    setDaysHydratedListener: (fn) => {
      const prev = onAllDaysHydrated;
      const next = typeof fn === 'function' ? fn : null;
      onAllDaysHydrated = next;
      return () => { if (onAllDaysHydrated === next) onAllDaysHydrated = prev; };
    }
  };
}
