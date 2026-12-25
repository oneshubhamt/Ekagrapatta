/* =========================================================================
 * 2C. LIVE WORKSPACE STORE & PURE STATE-LOOKUP ACCESSORS (DOM-FREE)
 * ========================================================================= */
let state = createDefaultState();
let activeDateKey = localDateKey();

function setState(next) {
  state = next;
}

function setActiveDateKey(next) {
  activeDateKey = next;
}

const storeHooks = {
  getRev: null,
  listNoteKeys: null,
  hasNoteKey: null
};

function registerStoreHooks(partial) {
  if (!partial || typeof partial !== 'object') return;
  if (typeof partial.getRev === 'function') storeHooks.getRev = partial.getRev;
  if (typeof partial.listNoteKeys === 'function') storeHooks.listNoteKeys = partial.listNoteKeys;
  if (typeof partial.hasNoteKey === 'function') storeHooks.hasNoteKey = partial.hasNoteKey;
}

function isLiveStoreState(s) {
  return Boolean(s === state && storeHooks.getRev);
}

function getStoreRevForState(s, storeName) {
  if (s === state && storeHooks.getRev) return storeHooks.getRev(storeName);
  return s?.clock?.seq ?? -1;
}

function getCacheRevToken(s, storeNames) {
  if (isLiveStoreState(s)) {
    return Array.isArray(storeNames)
      ? storeNames.map((name) => getStoreRevForState(s, name)).join(':')
      : String(getStoreRevForState(s, storeNames));
  }
  return `snap:${s?.clock?.seq ?? -1}:${s?.clock?.updatedAt ?? 0}`;
}

function getLiveNoteKeyCount(s) {
  return (s === state && storeHooks.listNoteKeys) ? storeHooks.listNoteKeys().length : 0;
}

function hasLiveNoteKey(s, key) {
  return (s === state && storeHooks.hasNoteKey) ? storeHooks.hasNoteKey(key) : false;
}

const findGoalById = (id, s = state) => s.goals.find((g) => g.id === id) || null;
const findDomainById = (goalId, domainId, s = state) => {
  const g = findGoalById(goalId, s);
  return g ? (g.domains.find((d) => d.id === domainId) || null) : null;
};

function resolveBlockLabels(blk, s = state, goalMap = null, domainMap = null) {
  const liveGoal = blk.goalId ? (goalMap ? goalMap.get(blk.goalId) : findGoalById(blk.goalId, s)) : null;
  const liveDom = (blk.goalId && blk.domainId)
    ? (domainMap ? domainMap.get(`${blk.goalId}::${blk.domainId}`) : findDomainById(blk.goalId, blk.domainId, s))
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
