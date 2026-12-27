/* =========================================================================
 * 2C. LIVE WORKSPACE STORE & PURE STATE-LOOKUP ACCESSORS (DOM-FREE)
 * ========================================================================= */
import { localDateKey } from './02a-utils-pure';
import { createDefaultState, sanitizeAccentToken } from './03-schema';
import type {
  DomainId,
  DomainRecord,
  GoalId,
  GoalLookupResult,
  GoalRecord,
  IsoDateKey,
  NullableSlots,
  StoreHooks,
  StoreRevName,
  WorkspaceState
} from './types/index';

export let state: WorkspaceState = createDefaultState();
export let activeDateKey: IsoDateKey = localDateKey();

export function setState(next: WorkspaceState): void {
  state = next;
}

export function setActiveDateKey(next: IsoDateKey): void {
  activeDateKey = next;
}

const storeHooks: NullableSlots<StoreHooks> = {
  getRev: null,
  listNoteKeys: null,
  hasNoteKey: null
};

export function registerStoreHooks(hooks: StoreHooks): void {
  if (!hooks || typeof hooks !== 'object') return;
  if (typeof hooks.getRev === 'function') storeHooks.getRev = hooks.getRev;
  if (typeof hooks.listNoteKeys === 'function') storeHooks.listNoteKeys = hooks.listNoteKeys;
  if (typeof hooks.hasNoteKey === 'function') storeHooks.hasNoteKey = hooks.hasNoteKey;
}

function isLiveStoreState(s: WorkspaceState | null | undefined): boolean {
  return Boolean(s === state && storeHooks.getRev);
}

export function getStoreRevForState(s: WorkspaceState | null | undefined, storeName: StoreRevName): number {
  if (s === state && storeHooks.getRev) return storeHooks.getRev(storeName);
  return s?.clock?.seq ?? -1;
}

export function getCacheRevToken(
  s: WorkspaceState | null | undefined,
  storeNames: StoreRevName | readonly StoreRevName[]
): string {
  if (isLiveStoreState(s)) {
    return typeof storeNames === 'string'
      ? String(getStoreRevForState(s, storeNames))
      : storeNames.map((name) => getStoreRevForState(s, name)).join(':');
  }
  return `snap:${s?.clock?.seq ?? -1}:${s?.clock?.updatedAt ?? 0}`;
}

export function getLiveNoteKeyCount(s: WorkspaceState | null | undefined): number {
  return (s === state && storeHooks.listNoteKeys) ? storeHooks.listNoteKeys().length : 0;
}

export function hasLiveNoteKey(s: WorkspaceState | null | undefined, key: string): boolean {
  return (s === state && storeHooks.hasNoteKey) ? storeHooks.hasNoteKey(key) : false;
}

export const findGoalById = (id: GoalId, s: WorkspaceState = state): GoalRecord | null =>
  s.goals.find((g) => g.id === id) || null;

export const findDomainById = (
  goalId: GoalId,
  domainId: DomainId,
  s: WorkspaceState = state
): DomainRecord | null => {
  const g = findGoalById(goalId, s);
  return g ? (g.domains.find((d) => d.id === domainId) || null) : null;
};

export function resolveBlockLabels(
  blk: { goalId?: GoalId | ''; domainId?: DomainId | '' },
  s: WorkspaceState = state,
  goalMap: Map<GoalId, GoalRecord> | null = null,
  domainMap: Map<string, DomainRecord> | null = null
): GoalLookupResult {
  const liveGoal = blk.goalId ? (goalMap ? (goalMap.get(blk.goalId) ?? null) : findGoalById(blk.goalId, s)) : null;
  const liveDom = (blk.goalId && blk.domainId)
    ? (domainMap ? (domainMap.get(`${blk.goalId}::${blk.domainId}`) ?? null) : findDomainById(blk.goalId, blk.domainId, s))
    : null;
  return {
    liveGoal: liveGoal || null,
    goalName: liveGoal ? liveGoal.name : 'Focus',
    goalKind: liveGoal ? liveGoal.kind : 'goal',
    goalStatus: liveGoal ? liveGoal.status : 'retired',
    accentToken: liveGoal ? sanitizeAccentToken(liveGoal.accentToken, liveGoal.kind) : 'sage',
    domainName: liveDom ? liveDom.name : 'Core Focus'
  };
}
