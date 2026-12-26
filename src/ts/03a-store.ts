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

const storeHooks: StoreHooks = {
  getRev: null,
  listNoteKeys: null,
  hasNoteKey: null
};

export function registerStoreHooks(partial: Partial<StoreHooks> | null | undefined): void {
  if (!partial || typeof partial !== 'object') return;
  if (typeof partial.getRev === 'function') storeHooks.getRev = partial.getRev;
  if (typeof partial.listNoteKeys === 'function') storeHooks.listNoteKeys = partial.listNoteKeys;
  if (typeof partial.hasNoteKey === 'function') storeHooks.hasNoteKey = partial.hasNoteKey;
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
    return Array.isArray(storeNames)
      ? storeNames.map((name) => getStoreRevForState(s, name)).join(':')
      : String(getStoreRevForState(s, storeNames as StoreRevName));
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
  blk: { goalId?: GoalId; domainId?: DomainId },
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
