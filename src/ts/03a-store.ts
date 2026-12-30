/* =========================================================================
 * 2C. LIVE WORKSPACE STORE & PURE STATE-LOOKUP ACCESSORS (DOM-FREE)
 * ========================================================================= */
import { localDateKey } from './02a-utils-pure';
import { createDefaultState, sanitizeAccentToken, sanitizeDevicePrefs } from './03-schema';
import type {
  DeepReadonly,
  DevicePrefs,
  DomainId,
  DomainRecord,
  GoalId,
  GoalLookupResult,
  GoalRecord,
  IsoDateKey,
  NoteKey,
  ReadonlyGoalRecord,
  ReadonlyWorkspaceState,
  StoreHooks,
  StoreRevName,
  WorkspaceState
} from './types/index';

let liveState: WorkspaceState = createDefaultState();
export let state: ReadonlyWorkspaceState = liveState;
export let activeDateKey: IsoDateKey = localDateKey();

/** Engine-only mutable store accessor (used exclusively by 05c-storage-engine.ts & test setup). */
export function getMutableState(): WorkspaceState {
  return liveState;
}

export function setState(next: WorkspaceState): void {
  liveState = next;
  state = next;
}

/** Pre-hydration boot setter for cached device preferences (theme/grayscale/textScale). */
export function initBootDevicePrefs(raw: Partial<DevicePrefs> | null | undefined): void {
  if (!raw) return;
  liveState.device = sanitizeDevicePrefs(raw, liveState.device);
}

export function setActiveDateKey(next: IsoDateKey): void {
  activeDateKey = next;
}

let storeHooks: StoreHooks | null = null;

export function registerStoreHooks(hooks: StoreHooks): void {
  storeHooks = hooks;
}

function isLiveStoreState(s: ReadonlyWorkspaceState | null | undefined): boolean {
  return Boolean(s === state && storeHooks);
}

export function getStoreRevForState(s: ReadonlyWorkspaceState | null | undefined, storeName: StoreRevName): number {
  if (s === state && storeHooks) return storeHooks.getRev(storeName);
  return s?.clock?.seq ?? -1;
}

export function getCacheRevToken(
  s: ReadonlyWorkspaceState | null | undefined,
  storeNames: StoreRevName | readonly StoreRevName[]
): string {
  if (isLiveStoreState(s)) {
    return typeof storeNames === 'string'
      ? String(getStoreRevForState(s, storeNames))
      : storeNames.map((name) => getStoreRevForState(s, name)).join(':');
  }
  return `snap:${s?.clock?.seq ?? -1}:${s?.clock?.updatedAt ?? 0}`;
}

export function getLiveNoteKeyCount(s: ReadonlyWorkspaceState | null | undefined): number {
  return (s === state && storeHooks) ? storeHooks.listNoteKeys().length : 0;
}

export function hasLiveNoteKey(s: ReadonlyWorkspaceState | null | undefined, key: NoteKey): boolean {
  return (s === state && storeHooks) ? storeHooks.hasNoteKey(key) : false;
}

export function findGoalById(id: GoalId, s: { readonly goals: GoalRecord[] }): GoalRecord | null;
export function findGoalById(id: GoalId, s?: ReadonlyWorkspaceState): ReadonlyGoalRecord | null;
export function findGoalById(id: GoalId, s: { readonly goals: readonly ReadonlyGoalRecord[] } = state): ReadonlyGoalRecord | null {
  return s.goals.find((g) => g.id === id) || null;
}

export function findDomainById(goalId: GoalId, domainId: DomainId, s: { readonly goals: GoalRecord[] }): DomainRecord | null;
export function findDomainById(goalId: GoalId, domainId: DomainId, s?: ReadonlyWorkspaceState): DeepReadonly<DomainRecord> | null;
export function findDomainById(
  goalId: GoalId,
  domainId: DomainId,
  s: { readonly goals: readonly ReadonlyGoalRecord[] } = state
): DeepReadonly<DomainRecord> | null {
  const g = s.goals.find((item) => item.id === goalId) || null;
  return g ? (g.domains.find((d) => d.id === domainId) || null) : null;
}

export function resolveBlockLabels(
  blk: { goalId?: GoalId | null; domainId?: DomainId | null },
  s: ReadonlyWorkspaceState = state,
  goalMap: ReadonlyMap<GoalId, ReadonlyGoalRecord> | null = null,
  domainMap: ReadonlyMap<string, DeepReadonly<DomainRecord>> | null = null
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
