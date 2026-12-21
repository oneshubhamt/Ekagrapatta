/* =========================================================================
 * 2B. CANONICAL STATE DEFAULTS, SANITIZATION & ENTITY LOOKUPS
 * ========================================================================= */
function cloneGoals(list) {
  return list.map((g) => ({
    id: g.id,
    kind: g.kind === 'track' ? 'track' : 'goal',
    name: g.name,
    targetDate: g.targetDate || '',
    tentative: g.tentative || '',
    status: g.status,
    domains: g.domains.map((d) => ({
      id: d.id,
      name: d.name,
      defaultPosture: d.defaultPosture === 'standing' ? 'standing' : 'seated',
      archived: Boolean(d.archived)
    }))
  }));
}

function createEmptyDay(floor = 4) {
  return {
    blocks: 0, focusMinutes: 0, standingBlocks: 0,
    floor: clampInt(floor, 1, 16, 4),
    napFree: true, recoveryWins: 0, review: '', friction: {}, sessions: []
  };
}

function sanitizeTextScale(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 100;
  let best = 100;
  let bestDiff = Infinity;
  for (const s of TEXT_SCALES) {
    const diff = Math.abs(s - n);
    if (diff < bestDiff) { best = s; bestDiff = diff; }
  }
  return best;
}

const initialTheme = () => document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
const initialGrayscale = () => document.documentElement.classList.contains('grayscale-mode');
const initialTextScale = () => sanitizeTextScale(document.documentElement.getAttribute('data-text-scale') || 100);

function createDefaultState() {
  const goals = cloneGoals(STARTER_GOALS);
  return {
    version: SCHEMA_VERSION, seq: 0, updatedAt: 0,
    activeGoalId: goals[0].id,
    activeDomainId: goals[0].domains[0].id,
    goals,
    focusMin: 25, restMin: 5, autoRest: true, timerEndBehavior: 'overtime',
    dailyFloor: 4, weekdayFloors: {}, posture: goals[0].domains[0].defaultPosture, intentText: '',
    theme: initialTheme(),
    grayscale: initialGrayscale(), textScale: initialTextScale(), chime: true, lastRestIdx: 0, restActivities: null, restRatingPrompt: true,
    voice: 'calm', frictionRules: null, lastBackupAt: 0,
    railState: 'auto', railModules: { posture: true, cues: true, sleep: true },
    designCraft: { atmosphere: true, veil: true },
    days: {},
    notes: {}
  };
}

function cleanSafeId(rawId, fallbackId, prefix) {
  const candidate = String(rawId || fallbackId || '').trim().slice(0, 48);
  return /^[a-zA-Z0-9_-]{1,48}$/.test(candidate) ? candidate : makeId(prefix);
}

function sanitizeDomain(raw, fallbackId, seenDomIds = null) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 40);
  if (!name) return null;
  let id = cleanSafeId(raw.id, fallbackId, 'dom');
  if (seenDomIds) {
    while (seenDomIds.has(id)) id = makeId('dom');
    seenDomIds.add(id);
  }
  return {
    id,
    name,
    defaultPosture: raw.defaultPosture === 'standing' ? 'standing' : 'seated',
    archived: Boolean(raw.archived)
  };
}

function sanitizeGoals(rawGoals, preferredActiveId) {
  const seenGoalIds = new Set();
  const seenDomIds = new Set();
  const out = [];
  if (Array.isArray(rawGoals)) {
    for (const raw of rawGoals.slice(0, MAX_GOALS)) {
      if (!raw || typeof raw !== 'object') continue;
      const name = String(raw.name || '').trim().slice(0, 48);
      if (!name) continue;
      let id = cleanSafeId(raw.id, '', 'goal');
      while (seenGoalIds.has(id)) id = makeId('goal');
      seenGoalIds.add(id);

      const domains = [];
      if (Array.isArray(raw.domains)) {
        for (const dRaw of raw.domains.slice(0, MAX_DOMAINS_PER_GOAL)) {
          const d = sanitizeDomain(dRaw, '', seenDomIds);
          if (!d) continue;
          domains.push(d);
        }
      }
      if (!domains.some((d) => !d.archived)) {
        let coreId = makeId('dom');
        while (seenDomIds.has(coreId)) coreId = makeId('dom');
        seenDomIds.add(coreId);
        domains.unshift({ id: coreId, name: 'Core Focus', defaultPosture: 'seated', archived: false });
      }

      const status = raw.status === 'active' || raw.status === 'archived' ? raw.status : 'parked';
      out.push({
        id,
        kind: raw.kind === 'track' ? 'track' : 'goal',
        name,
        targetDate: parseIsoDate(raw.targetDate) ? String(raw.targetDate) : '',
        tentative: String(raw.tentative || '').trim().slice(0, 40),
        status,
        domains
      });
    }
  }

  const goals = out.length > 0 ? out : cloneGoals(STARTER_GOALS);

  // Enforce invariant: EXACTLY ONE goal/track is 'active'
  let activeGoal = goals.find((g) => g.id === preferredActiveId && g.status !== 'archived')
    || goals.find((g) => g.status === 'active')
    || goals.find((g) => g.status === 'parked')
    || goals[0];
  for (const g of goals) {
    if (g.id === activeGoal.id) g.status = 'active';
    else if (g.status === 'active') g.status = 'parked';
  }
  return { goals, activeGoalId: activeGoal.id };
}

function cloneFrictionRules(rules) {
  return rules.map((r) => ({ id: r.id, text: r.text }));
}

function sanitizeFrictionRules(raw) {
  if (!Array.isArray(raw)) return null;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text || '').trim().slice(0, 96);
    if (!text) continue;
    let id = cleanSafeId(item.id, '', 'cue');
    while (seen.has(id)) id = makeId('cue');
    seen.add(id);
    out.push({ id, text });
    if (out.length >= MAX_FRICTION_RULES) break;
  }
  return out.length > 0 ? out : null;
}

function getFrictionRules(s = state) {
  if (Array.isArray(s?.frictionRules) && s.frictionRules.length > 0) return s.frictionRules;
  return s?.voice === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES;
}

function getHighFrictionMin(s = state) {
  const len = getFrictionRules(s).length;
  return Math.max(1, Math.ceil(len * 0.7));
}

function cloneRestActivities(list) {
  return list.map((a) => ({ id: a.id, title: a.title, desc: a.desc || '' }));
}

function sanitizeRestActivities(raw) {
  if (!Array.isArray(raw)) return null;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const title = String(item.title || '').trim().slice(0, 64);
    if (!title) continue;
    const desc = String(item.desc || '').trim().slice(0, 160);
    let id = cleanSafeId(item.id, '', 'rest');
    while (seen.has(id)) id = makeId('rest');
    seen.add(id);
    out.push({ id, title, desc });
    if (out.length >= MAX_REST_ACTIVITIES) break;
  }
  return out.length > 0 ? out : null;
}

function getRestActivities(s = state) {
  if (Array.isArray(s?.restActivities) && s.restActivities.length > 0) return s.restActivities;
  const isDir = s?.voice === 'direct';
  return REST_ACTIVITIES.map((a) => ({
    id: a.id,
    title: (isDir && a.directTitle) ? a.directTitle : a.title,
    desc: (isDir && a.directDesc) ? a.directDesc : a.desc
  }));
}

function sanitizeTimerEndBehavior(raw) {
  return raw === 'auto' ? 'auto' : 'overtime';
}

function sanitizeRailState(raw) {
  return (raw === 'open' || raw === 'collapsed') ? raw : 'auto';
}

function sanitizeRailModules(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    posture: typeof src.posture === 'boolean' ? src.posture : true,
    cues: typeof src.cues === 'boolean' ? src.cues : true,
    sleep: typeof src.sleep === 'boolean' ? src.sleep : true
  };
}

function getRailModules(s = state) {
  const m = s?.railModules;
  if (m && typeof m.posture === 'boolean' && typeof m.cues === 'boolean' && typeof m.sleep === 'boolean') return m;
  return sanitizeRailModules(m);
}

function sanitizeDesignCraft(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const k of DESIGN_CRAFT_KEYS) out[k] = typeof src[k] === 'boolean' ? src[k] : true;
  return out;
}

function getDesignCraft(s = state) {
  const c = s?.designCraft;
  if (c && DESIGN_CRAFT_KEYS.every((k) => typeof c[k] === 'boolean')) return c;
  return sanitizeDesignCraft(c);
}

function hasAnyRailModule(s = state) {
  const m = getRailModules(s);
  return m.posture || m.cues || m.sleep;
}

function isRailExpanded(s = state) {
  if (!hasAnyRailModule(s)) return false;
  if (s?.railState === 'open') return true;
  if (s?.railState === 'collapsed') return false;
  return s?.voice === 'direct';
}

function sanitizeDay(raw, defaultFloor) {
  if (!raw || typeof raw !== 'object') return createEmptyDay(defaultFloor);
  const friction = {};
  if (raw.friction && typeof raw.friction === 'object') {
    let fCount = 0;
    for (const [k, v] of Object.entries(raw.friction)) {
      if (v === true && /^[a-zA-Z0-9_-]{1,48}$/.test(k)) {
        friction[k] = true;
        fCount += 1;
        if (fCount >= 24) break;
      }
    }
  }
  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions.filter((s) => s && typeof s === 'object').slice(0, 100).map((s) => ({
        ts: clampInt(s.ts, 0, Number.MAX_SAFE_INTEGER, 0),
        time: String(s.time || '').slice(0, 12),
        goalId: String(s.goalId || '').slice(0, 48),
        goalName: String(s.goalName || 'Focus').slice(0, 48),
        domainId: String(s.domainId || '').slice(0, 48),
        domainName: String(s.domainName || 'Core Focus').slice(0, 40),
        intent: String(s.intent || '').trim().slice(0, 100),
        minutes: clampInt(s.minutes, 1, 240, 25),
        posture: s.posture === 'standing' ? 'standing' : 'seated',
        isRecovery: Boolean(s.isRecovery),
        isManual: Boolean(s.isManual),
        isPartial: Boolean(s.isPartial),
        plannedMinutes: (s.plannedMinutes !== null && s.plannedMinutes !== undefined && s.plannedMinutes !== '')
          ? clampInt(s.plannedMinutes, 1, 180, null)
          : null,
        rating: isValidRating(s.rating) ? s.rating : null
      }))
    : [];

  return {
    blocks: clampInt(raw.blocks, 0, 100, sessions.filter((s) => !s.isPartial).length),
    focusMinutes: clampInt(raw.focusMinutes, 0, 1440, sessions.reduce((a, s) => a + s.minutes, 0)),
    standingBlocks: clampInt(raw.standingBlocks, 0, 100, sessions.filter((s) => s.posture === 'standing' && !s.isPartial).length),
    floor: clampInt(raw.floor, 1, 16, defaultFloor),
    napFree: typeof raw.napFree === 'boolean' ? raw.napFree : true,
    recoveryWins: clampInt(raw.recoveryWins, 0, 50, 0),
    review: typeof raw.review === 'string' ? raw.review.trim().slice(0, 200) : '',
    friction,
    sessions
  };
}

function isValidNoteKey(key) {
  return key === SCRATCH_KEY || /^domain:[a-zA-Z0-9_-]{1,48}$/.test(String(key || ''));
}

function sanitizeNote(key, raw) {
  if (!isValidNoteKey(key) || !raw || typeof raw !== 'object') return null;
  const body = typeof raw.body === 'string' ? raw.body.slice(0, NOTE_MAX_CHARS) : '';
  if (!body) return null;
  const rec = {
    key,
    body,
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now())
  };
  if (key !== SCRATCH_KEY) {
    rec.domainId = key.slice(7);
    if (typeof raw.goalId === 'string' && raw.goalId) rec.goalId = raw.goalId.slice(0, 48);
  }
  return rec;
}

function sanitizeNotes(rawNotes) {
  const out = {};
  if (!rawNotes || typeof rawNotes !== 'object') return out;
  const entries = Array.isArray(rawNotes)
    ? rawNotes.map((r) => [r?.key, r])
    : Object.entries(rawNotes);
  let count = 0;
  for (const [k, v] of entries) {
    if (count >= 1201) break;
    const clean = sanitizeNote(k, v);
    if (clean) {
      if (!out[clean.key]) count += 1;
      out[clean.key] = clean;
    }
  }
  return out;
}

function sanitizeWeekdayFloors(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
  for (const wd of WEEKDAYS) {
    const val = rawMap[wd.key];
    if (typeof val !== 'number' && typeof val !== 'string') continue;
    if (typeof val === 'string' && val.trim() === '') continue;
    const n = Math.round(Number(val));
    if (Number.isFinite(n) && n >= 1 && n <= 16) out[wd.key] = n;
  }
  return out;
}

function getFloorForDate(s, dateKey) {
  const fallback = clampInt(s?.dailyFloor, 1, 16, 4);
  const dt = parseIsoDate(dateKey);
  if (!dt || !s?.weekdayFloors) return fallback;
  const tpl = s.weekdayFloors[String(dt.getDay())];
  return (typeof tpl === 'number' && Number.isInteger(tpl) && tpl >= 1 && tpl <= 16) ? tpl : fallback;
}

function sanitizeState(raw) {
  const def = createDefaultState();
  if (!raw || typeof raw !== 'object') return def;

  const { goals, activeGoalId } = sanitizeGoals(raw.goals, raw.activeGoalId);
  const activeGoal = goals.find((g) => g.id === activeGoalId) || goals[0];
  const activeDomains = activeGoal.domains.filter((d) => !d.archived);
  const chosenDomain = activeDomains.find((d) => d.id === raw.activeDomainId) || activeDomains[0];

  const dailyFloor = clampInt(raw.dailyFloor, 1, 16, def.dailyFloor);
  const weekdayFloors = sanitizeWeekdayFloors(raw.weekdayFloors);
  const restActivities = sanitizeRestActivities(raw.restActivities);
  const restLen = restActivities ? restActivities.length : REST_ACTIVITIES.length;
  const floorProbe = { dailyFloor, weekdayFloors };
  const days = {};
  if (raw.days && typeof raw.days === 'object') {
    for (const [k, v] of Object.entries(raw.days)) {
      if (parseIsoDate(k)) days[k] = sanitizeDay(v, getFloorForDate(floorProbe, k));
    }
  }

  return {
    version: SCHEMA_VERSION,
    seq: clampInt(raw.seq, 0, Number.MAX_SAFE_INTEGER, 0),
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    activeGoalId,
    activeDomainId: chosenDomain.id,
    goals,
    focusMin: clampInt(raw.focusMin, 1, 180, def.focusMin),
    restMin: clampInt(raw.restMin, 1, 60, def.restMin),
    autoRest: typeof raw.autoRest === 'boolean' ? raw.autoRest : def.autoRest,
    timerEndBehavior: sanitizeTimerEndBehavior(raw.timerEndBehavior),
    dailyFloor,
    weekdayFloors,
    posture: raw.posture === 'standing' ? 'standing' : (raw.posture === 'seated' ? 'seated' : chosenDomain.defaultPosture),
    intentText: typeof raw.intentText === 'string' ? raw.intentText.slice(0, 100) : '',
    theme: raw.theme === 'dark' ? 'dark' : (raw.theme === 'light' ? 'light' : def.theme),
    grayscale: Boolean(raw.grayscale),
    textScale: sanitizeTextScale(raw.textScale),
    chime: typeof raw.chime === 'boolean' ? raw.chime : def.chime,
    lastRestIdx: clampInt(raw.lastRestIdx, 0, restLen - 1, 0),
    restActivities,
    restRatingPrompt: typeof raw.restRatingPrompt === 'boolean' ? raw.restRatingPrompt : def.restRatingPrompt,
    voice: raw.voice === 'direct' ? 'direct' : 'calm',
    frictionRules: sanitizeFrictionRules(raw.frictionRules),
    lastBackupAt: clampInt(raw.lastBackupAt, 0, Number.MAX_SAFE_INTEGER, 0),
    railState: sanitizeRailState(raw.railState),
    railModules: sanitizeRailModules(raw.railModules),
    designCraft: sanitizeDesignCraft(raw.designCraft),
    days,
    notes: sanitizeNotes(raw.notes)
  };
}

// Domain & Goal lookup helpers
const getActiveGoal = (s = state) => s.goals.find((g) => g.id === s.activeGoalId) || s.goals[0];
const orderedGoalsList = (s = state) => [
  ...s.goals.filter((g) => g.status === 'active'),
  ...s.goals.filter((g) => g.status === 'parked'),
  ...s.goals.filter((g) => g.status === 'archived')
];
const getActiveDomains = (goal) => goal.domains.filter((d) => !d.archived);
const getActiveDomain = (s = state) => {
  const g = getActiveGoal(s);
  const open = getActiveDomains(g);
  return open.find((d) => d.id === s.activeDomainId) || open[0];
};
const findGoalById = (id, s = state) => s.goals.find((g) => g.id === id) || null;
const findDomainById = (goalId, domainId, s = state) => {
  const g = findGoalById(goalId, s);
  return g ? (g.domains.find((d) => d.id === domainId) || null) : null;
};
function findDomainContext(domainId, s = state) {
  for (const g of s.goals) {
    const d = g.domains.find((item) => item.id === domainId);
    if (d) return { goal: g, domain: d };
  }
  return null;
}
function resolveSessionLabels(sess, s = state, goalMap = null, domainMap = null) {
  const liveGoal = sess.goalId ? (goalMap ? goalMap.get(sess.goalId) : findGoalById(sess.goalId, s)) : null;
  const liveDom = (sess.goalId && sess.domainId)
    ? (domainMap ? domainMap.get(`${sess.goalId}::${sess.domainId}`) : findDomainById(sess.goalId, sess.domainId, s))
    : null;
  return {
    liveGoal: liveGoal || null,
    goalName: liveGoal ? liveGoal.name : (sess.goalName || 'Focus'),
    goalKind: liveGoal ? liveGoal.kind : 'goal',
    goalStatus: liveGoal ? liveGoal.status : 'archived',
    domainName: liveDom ? liveDom.name : (sess.domainName || 'Core Focus')
  };
}
const domainNoteKey = (domainId) => `domain:${domainId}`;

const pickNextRestIdx = (cur, s = state) => {
  const len = getRestActivities(s).length;
  return len <= 1 ? 0 : (cur + 1 + Math.floor(Math.random() * (len - 1))) % len;
};
const getDayReadOnly = (s, k) => s.days[k] || createEmptyDay(getFloorForDate(s, k));
const ensureDay = (s, k) => (s.days[k] ||= createEmptyDay(getFloorForDate(s, k)));
