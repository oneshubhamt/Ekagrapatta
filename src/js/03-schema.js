/* =========================================================================
 * 2B. CANONICAL SCHEMA v5 DEFAULTS, SANITIZATION, RHYTHM PROFILES & SEASONS
 * ========================================================================= */
function defaultAccentForKind(kind) {
  return kind === 'track' ? 'slate' : 'sage';
}

function sanitizeAccentToken(raw, kind) {
  return GOAL_ACCENT_TOKENS.includes(raw) ? raw : defaultAccentForKind(kind);
}

function sanitizePauseState(rawPause) {
  if (!rawPause || typeof rawPause !== 'object') return null;
  const pausedAt = clampInt(rawPause.pausedAt, 0, Number.MAX_SAFE_INTEGER, 0);
  const resumeDate = isValidIsoDate(rawPause.resumeDate) ? String(rawPause.resumeDate) : '';
  const note = typeof rawPause.note === 'string' ? rawPause.note.trim().slice(0, 160) : '';
  if (!pausedAt && !resumeDate && !note) return null;
  return { pausedAt: pausedAt || Date.now(), resumeDate, note };
}

function sanitizePattaSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const topDomains = Array.isArray(raw.topDomains)
    ? raw.topDomains.filter((d) => d && typeof d === 'object').slice(0, 8).map((d) => ({
        id: cleanSafeId(d.id, '', 'dom'),
        name: String(d.name || 'Core Focus').trim().slice(0, 40) || 'Core Focus',
        minutes: clampInt(d.minutes, 0, Number.MAX_SAFE_INTEGER, 0)
      }))
    : [];
  const peakHour = (raw.peakHour !== null && raw.peakHour !== undefined && raw.peakHour !== '')
    ? clampInt(raw.peakHour, 0, 23, null)
    : null;
  return {
    totalMinutes: clampInt(raw.totalMinutes, 0, Number.MAX_SAFE_INTEGER, 0),
    totalBlocks: clampInt(raw.totalBlocks, 0, Number.MAX_SAFE_INTEGER, 0),
    activeDays: clampInt(raw.activeDays, 0, 100000, 0),
    peakHour,
    topDomains,
    reflection: typeof raw.reflection === 'string' ? raw.reflection.trim().slice(0, 500) : ''
  };
}

function sanitizeGoalPhases(rawPhases) {
  if (!Array.isArray(rawPhases)) return [];
  const seen = new Set();
  const out = [];
  for (const p of rawPhases.slice(0, MAX_PHASES_PER_GOAL)) {
    if (!p || typeof p !== 'object') continue;
    const name = String(p.name || '').trim().slice(0, 48);
    if (!name) continue;
    let id = cleanSafeId(p.id, '', 'phs');
    while (seen.has(id)) id = makeId('phs');
    seen.add(id);
    const startDate = isValidIsoDate(p.startDate) ? String(p.startDate) : '';
    const rawEnd = isValidIsoDate(p.endDate) ? String(p.endDate) : '';
    const endDate = (startDate && rawEnd && rawEnd < startDate) ? startDate : rawEnd;
    out.push({
      id,
      name,
      startDate,
      endDate,
      focusNote: typeof p.focusNote === 'string' ? p.focusNote.trim().slice(0, 160) : ''
    });
  }
  return out;
}

function sanitizeTrackCycles(rawCycles) {
  if (!Array.isArray(rawCycles)) return [];
  const seen = new Set();
  const out = [];
  for (const cy of rawCycles.slice(0, MAX_CYCLES_PER_TRACK)) {
    if (!cy || typeof cy !== 'object') continue;
    const name = String(cy.name || '').trim().slice(0, 48);
    if (!name) continue;
    let id = cleanSafeId(cy.id, '', 'cyc');
    while (seen.has(id)) id = makeId('cyc');
    seen.add(id);
    const startDate = isValidIsoDate(cy.startDate) ? String(cy.startDate) : '';
    const rawEnd = isValidIsoDate(cy.endDate) ? String(cy.endDate) : '';
    const endDate = (startDate && rawEnd && rawEnd < startDate) ? startDate : rawEnd;
    const status = cy.status === 'closed' ? 'closed' : 'active';
    out.push({
      id,
      name,
      startDate,
      endDate,
      weeklyTargetDays: clampInt(cy.weeklyTargetDays, 1, 7, 4),
      weeklyTargetBlocks: clampInt(cy.weeklyTargetBlocks, 1, 112, 16),
      status,
      closedAt: status === 'closed' ? clampInt(cy.closedAt, 0, Number.MAX_SAFE_INTEGER, null) : null,
      pattaSnapshot: status === 'closed' ? sanitizePattaSnapshot(cy.pattaSnapshot) : null
    });
  }
  return out;
}

function cloneGoal(g) {
  return {
    id: g.id,
    kind: g.kind === 'track' ? 'track' : 'goal',
    name: g.name,
    accentToken: sanitizeAccentToken(g.accentToken, g.kind),
    status: GOAL_STATUSES.includes(g.status) ? g.status : 'planned',
    sortOrder: clampInt(g.sortOrder, 0, 100000, 0),
    createdAt: clampInt(g.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
    startDate: g.startDate || '',
    targetDate: g.targetDate || '',
    tentative: g.tentative || '',
    pauseState: g.pauseState ? { ...g.pauseState } : null,
    closedAt: g.closedAt ? clampInt(g.closedAt, 0, Number.MAX_SAFE_INTEGER, null) : null,
    updatedAt: clampInt(g.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    phases: Array.isArray(g.phases) ? g.phases.map((p) => ({ ...p })) : [],
    cycles: Array.isArray(g.cycles) ? g.cycles.map((cy) => ({
      ...cy,
      pattaSnapshot: cy.pattaSnapshot ? {
        ...cy.pattaSnapshot,
        topDomains: cy.pattaSnapshot.topDomains.map((d) => ({ ...d }))
      } : null
    })) : [],
    domains: g.domains.map((d) => ({
      id: d.id,
      name: d.name,
      defaultPosture: d.defaultPosture === 'standing' ? 'standing' : 'seated',
      archived: Boolean(d.archived)
    })),
    pattaSnapshot: g.pattaSnapshot ? {
      ...g.pattaSnapshot,
      topDomains: g.pattaSnapshot.topDomains.map((d) => ({ ...d }))
    } : null
  };
}

function cloneGoals(list) {
  return list.map(cloneGoal);
}

function cloneCalendarEvent(evt) {
  return {
    ...evt,
    recurrence: evt.recurrence ? {
      ...evt.recurrence,
      byWeekday: [...evt.recurrence.byWeekday],
      exDates: [...evt.recurrence.exDates]
    } : null
  };
}

function sanitizeDayCutoff(raw) {
  return clampInt(raw, 0, MAX_DAY_CUTOFF_MIN, 0);
}

function sanitizeDayWindow(raw, cutoffMin = 0) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cut = sanitizeDayCutoff(cutoffMin);
  const maxEnd = 1440 + cut;
  const maxStart = Math.min(1380, maxEnd - 60);
  const fallbackStart = Math.max(cut, Math.min(maxStart, DEFAULT_DAY_WINDOW.dayStartMin));
  const dayStartMin = clampInt(src.dayStartMin, cut, maxStart, fallbackStart);
  const minEnd = Math.min(maxEnd, dayStartMin + 60);
  const fallbackEnd = Math.min(maxEnd, Math.max(minEnd, DEFAULT_DAY_WINDOW.dayEndMin));
  const dayEndMin = clampInt(src.dayEndMin, minEnd, maxEnd, fallbackEnd);
  return { dayStartMin, dayEndMin };
}

function sanitizeFloorUnit(raw) {
  return raw === 'minutes' ? 'minutes' : 'blocks';
}

function sanitizeModeCalc(raw) {
  return raw === 'relative' ? 'relative' : 'explicit';
}

function snapSteppedVal(raw, unit, minVal, maxVal, fallback) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const stepped = unit === 'minutes' ? Math.round(n / 15) * 15 : Math.round(n);
  return Math.min(maxVal, Math.max(minVal, stepped));
}

const snapFloorVal = (raw, unit, minVal, fallback) => snapSteppedVal(raw, unit, minVal, unit === 'minutes' ? 720 : 16, fallback);
const snapOffsetVal = (raw, unit, minVal, maxVal, fallback) => snapSteppedVal(raw, unit, minVal, maxVal, fallback);

function sanitizeRhythmWeek(raw, allowNull = false) {
  if (allowNull && (raw === null || raw === undefined)) return null;
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const wd of WEEKDAYS) {
    out[wd.key] = DAY_MODES.includes(src[wd.key]) ? src[wd.key] : 'standard';
  }
  return out;
}

function createDefaultRhythmProfile(unit = 'blocks') {
  const u = sanitizeFloorUnit(unit);
  return {
    modeCalc: 'explicit',
    modes: { ...DEFAULT_FLOOR_MODES[u] },
    offsets: { ...DEFAULT_FLOOR_OFFSETS[u] },
    week: { ...DEFAULT_RHYTHM_WEEK }
  };
}

function sanitizeRhythmProfile(raw, unit = 'blocks', allowNullWeek = false) {
  const u = sanitizeFloorUnit(unit);
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawModes = src.modes && typeof src.modes === 'object' ? src.modes : {};
  const rawOffsets = src.offsets && typeof src.offsets === 'object' ? src.offsets : {};
  const defM = DEFAULT_FLOOR_MODES[u];
  const defO = DEFAULT_FLOOR_OFFSETS[u];
  const maxVal = u === 'minutes' ? 720 : 16;
  const minStd = u === 'minutes' ? 15 : 1;
  const standard = snapFloorVal(rawModes.standard, u, minStd, defM.standard);
  const minLightOff = Math.max(u === 'minutes' ? -360 : -15, -standard);
  const maxSprintOff = Math.min(u === 'minutes' ? 360 : 15, maxVal - standard);
  return {
    modeCalc: sanitizeModeCalc(src.modeCalc),
    modes: {
      rest: snapFloorVal(rawModes.rest, u, 0, defM.rest),
      light: snapFloorVal(rawModes.light, u, 0, defM.light),
      standard,
      sprint: snapFloorVal(rawModes.sprint, u, minStd, defM.sprint)
    },
    offsets: {
      light: snapOffsetVal(rawOffsets.light, u, minLightOff, 0, Math.max(minLightOff, defO.light)),
      sprint: snapOffsetVal(rawOffsets.sprint, u, 0, maxSprintOff, Math.min(maxSprintOff, defO.sprint))
    },
    week: sanitizeRhythmWeek(src.week, allowNullWeek)
  };
}

function cloneRhythmProfile(p) {
  return {
    modeCalc: sanitizeModeCalc(p?.modeCalc),
    modes: { ...(p?.modes || DEFAULT_FLOOR_MODES.blocks) },
    offsets: { ...(p?.offsets || DEFAULT_FLOOR_OFFSETS.blocks) },
    week: p?.week ? { ...p.week } : null
  };
}

function sanitizeRhythmSeasons(rawSeasons, fallbackUnit = 'blocks') {
  if (!Array.isArray(rawSeasons)) return [];
  const seenIds = new Set();
  const parsed = [];
  for (const sn of rawSeasons.slice(0, MAX_RHYTHM_SEASONS)) {
    if (!sn || typeof sn !== 'object') continue;
    const name = String(sn.name || '').trim().slice(0, 48);
    if (!name || !isValidIsoDate(sn.startDate) || !isValidIsoDate(sn.endDate)) continue;
    const startDate = String(sn.startDate);
    const endDate = String(sn.endDate) < startDate ? startDate : String(sn.endDate);
    let id = cleanSafeId(sn.id, '', 'sea');
    while (seenIds.has(id)) id = makeId('sea');
    seenIds.add(id);
    const unit = sn.unit ? sanitizeFloorUnit(sn.unit) : sanitizeFloorUnit(fallbackUnit);
    const prof = sanitizeRhythmProfile(sn, unit, true);
    parsed.push({
      id,
      name,
      startDate,
      endDate,
      unit,
      modeCalc: prof.modeCalc,
      modes: prof.modes,
      offsets: prof.offsets,
      week: prof.week,
      note: typeof sn.note === 'string' ? sn.note.trim().slice(0, 160) : ''
    });
  }
  parsed.sort((a, b) => (a.startDate === b.startDate ? a.endDate.localeCompare(b.endDate) : a.startDate.localeCompare(b.startDate)));
  const out = [];
  for (const sea of parsed) {
    if (out.length > 0 && sea.startDate <= out[out.length - 1].endDate) continue;
    out.push(sea);
  }
  return out;
}

function cloneRhythmSeasons(list) {
  if (!Array.isArray(list)) return [];
  return list.map((sn) => ({
    id: sn.id,
    name: sn.name,
    startDate: sn.startDate,
    endDate: sn.endDate,
    unit: sanitizeFloorUnit(sn.unit),
    ...cloneRhythmProfile(sn),
    note: sn.note || ''
  }));
}

function sanitizeFloorLocked(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const unit = sanitizeFloorUnit(raw.unit);
  const value = snapFloorVal(raw.value, unit, 0, null);
  return value === null ? null : { value, unit };
}

function createEmptyDay() {
  return {
    dayMode: null,
    floorLocked: null,
    floorPinned: false,
    napFree: true,
    headline: '',
    friction: {},
    blocks: [],
    updatedAt: 0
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

const initialTheme = () => (typeof document !== 'undefined' && document.documentElement?.getAttribute('data-theme') === 'dark') ? 'dark' : 'light';
const initialGrayscale = () => Boolean(typeof document !== 'undefined' && document.documentElement?.classList?.contains('grayscale-mode'));
const initialTextScale = () => sanitizeTextScale((typeof document !== 'undefined' && document.documentElement?.getAttribute('data-text-scale')) || 100);

function createDefaultState() {
  const goals = cloneGoals(STARTER_GOALS);
  return {
    clock: { version: SCHEMA_VERSION, seq: 0, updatedAt: 0, notesUpdatedAt: 0 },
    config: {
      dayWindow: { ...DEFAULT_DAY_WINDOW },
      dayCutoffMin: 0,
      focusMin: 25,
      restMin: 5,
      autoRest: true,
      timerEndBehavior: 'overtime',
      floorUnit: 'blocks',
      defaultRhythm: createDefaultRhythmProfile('blocks'),
      seasons: [],
      restActivities: null,
      restRatingPrompt: true,
      voice: 'calm',
      frictionRules: null
    },
    workspace: {
      activeGoalContextId: goals[0].id,
      activeDomainId: goals[0].domains[0].id
    },
    local: {
      lastBackupAt: 0,
      intentText: '',
      posture: goals[0].domains[0].defaultPosture,
      lastRestIdx: 0
    },
    device: {
      theme: initialTheme(),
      grayscale: initialGrayscale(),
      textScale: initialTextScale(),
      chime: true,
      railState: 'auto',
      railModules: { posture: true, cues: true, sleep: true },
      designCraft: { atmosphere: true, veil: true }
    },
    goals,
    days: {},
    calendar: {}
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

function sanitizeGoal(raw, fallbackOrder = 0, seenGoalIds = null, seenDomIds = null) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 48);
  if (!name) return null;
  const kind = raw.kind === 'track' ? 'track' : 'goal';
  let id = cleanSafeId(raw.id, '', kind);
  if (seenGoalIds) {
    while (seenGoalIds.has(id)) id = makeId(kind);
    seenGoalIds.add(id);
  }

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
    if (seenDomIds) {
      while (seenDomIds.has(coreId)) coreId = makeId('dom');
      seenDomIds.add(coreId);
    }
    domains.unshift({ id: coreId, name: 'Core Focus', defaultPosture: 'seated', archived: false });
  }

  const status = GOAL_STATUSES.includes(raw.status) ? raw.status : 'planned';
  const createdAt = clampInt(raw.createdAt, 0, Number.MAX_SAFE_INTEGER, 0);
  const updatedAt = clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, createdAt);
  const startDate = isValidIsoDate(raw.startDate) ? String(raw.startDate) : '';
  const targetDate = isValidIsoDate(raw.targetDate) ? String(raw.targetDate) : '';
  const isTerminal = status === 'completed' || status === 'retired';

  return {
    id,
    kind,
    name,
    accentToken: sanitizeAccentToken(raw.accentToken, kind),
    status,
    sortOrder: clampInt(raw.sortOrder, 0, 100000, fallbackOrder),
    createdAt,
    startDate,
    targetDate,
    tentative: String(raw.tentative || '').trim().slice(0, 40),
    pauseState: status === 'paused' ? sanitizePauseState(raw.pauseState) : null,
    closedAt: isTerminal ? clampInt(raw.closedAt, 0, Number.MAX_SAFE_INTEGER, null) : null,
    updatedAt,
    phases: kind === 'goal' ? sanitizeGoalPhases(raw.phases) : [],
    cycles: kind === 'track' ? sanitizeTrackCycles(raw.cycles) : [],
    domains,
    pattaSnapshot: (kind === 'goal' && status === 'completed') ? sanitizePattaSnapshot(raw.pattaSnapshot) : null
  };
}

function sortGoalsDeterministically(list) {
  return list.sort((a, b) => (a.sortOrder - b.sortOrder) || (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
}

function normalizeGoalActiveInvariants(goals, preferredContextId = '') {
  sortGoalsDeterministically(goals);
  const openGoals = goals.filter((g) => g.kind === 'goal' && g.status !== 'completed' && g.status !== 'retired');
  let primaryGoal = openGoals.find((g) => g.id === preferredContextId && g.status === 'active')
    || openGoals.find((g) => g.status === 'active')
    || null;

  for (const g of goals) {
    if (g.kind === 'goal' && g.status === 'active' && (!primaryGoal || g.id !== primaryGoal.id)) {
      g.status = 'paused';
    }
  }

  const activeTracks = [];
  const preferredTrack = goals.find((g) => g.kind === 'track' && g.status === 'active' && g.id === preferredContextId);
  if (preferredTrack) activeTracks.push(preferredTrack);
  for (const g of goals) {
    if (g.kind === 'track' && g.status === 'active' && !activeTracks.includes(g)) {
      if (activeTracks.length < MAX_ACTIVE_TRACKS) activeTracks.push(g);
      else g.status = 'paused';
    }
  }

  if (!primaryGoal && activeTracks.length === 0) {
    const fallback = openGoals.find((g) => g.id === preferredContextId)
      || openGoals[0]
      || goals.find((g) => g.status !== 'completed' && g.status !== 'retired')
      || goals[0];
    fallback.status = 'active';
    fallback.pauseState = null;
    fallback.closedAt = null;
    if (fallback.kind === 'goal') primaryGoal = fallback;
    else activeTracks.push(fallback);
  }

  const activeIds = new Set([
    ...(primaryGoal ? [primaryGoal.id] : []),
    ...activeTracks.map((t) => t.id)
  ]);
  const activeGoalContextId = activeIds.has(preferredContextId)
    ? preferredContextId
    : (primaryGoal ? primaryGoal.id : activeTracks[0].id);

  return { goals, activeGoalContextId };
}

function sanitizeGoals(rawGoals, preferredContextId = '') {
  const seenGoalIds = new Set();
  const seenDomIds = new Set();
  const out = [];
  if (Array.isArray(rawGoals)) {
    const slice = rawGoals.slice(0, MAX_GOALS);
    for (let i = 0; i < slice.length; i += 1) {
      const g = sanitizeGoal(slice[i], i, seenGoalIds, seenDomIds);
      if (g) out.push(g);
    }
  }
  const goals = out.length > 0 ? out : cloneGoals(STARTER_GOALS);
  return normalizeGoalActiveInvariants(goals, preferredContextId);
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

function getFrictionRules(s) {
  if (Array.isArray(s?.config?.frictionRules) && s.config.frictionRules.length > 0) return s.config.frictionRules;
  return s?.config?.voice === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES;
}

function getHighFrictionMin(s) {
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

function getRestActivities(s) {
  if (Array.isArray(s?.config?.restActivities) && s.config.restActivities.length > 0) return s.config.restActivities;
  const isDir = s?.config?.voice === 'direct';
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

function getRailModules(s) {
  const m = s?.device?.railModules;
  if (m && typeof m.posture === 'boolean' && typeof m.cues === 'boolean' && typeof m.sleep === 'boolean') return m;
  return sanitizeRailModules(m);
}

function sanitizeDesignCraft(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const k of DESIGN_CRAFT_KEYS) out[k] = typeof src[k] === 'boolean' ? src[k] : true;
  return out;
}

function getDesignCraft(s) {
  const c = s?.device?.designCraft;
  if (c && DESIGN_CRAFT_KEYS.every((k) => typeof c[k] === 'boolean')) return c;
  return sanitizeDesignCraft(c);
}

function hasAnyRailModule(s) {
  const m = getRailModules(s);
  return m.posture || m.cues || m.sleep;
}

function isRailExpanded(s) {
  if (!hasAnyRailModule(s)) return false;
  if (s?.device?.railState === 'open') return true;
  if (s?.device?.railState === 'collapsed') return false;
  return s?.config?.voice === 'direct';
}

function sanitizeBlockRef(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = String(raw.kind || '').trim().slice(0, 32);
  const id = String(raw.id || '').trim().slice(0, 64);
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(kind) || !/^[a-zA-Z0-9_:-]{1,64}$/.test(id)) return null;
  return { kind, id };
}

function sanitizeBlock(raw, seenIds = null) {
  if (!raw || typeof raw !== 'object') return null;
  let id = cleanSafeId(raw.id, '', 'blk');
  if (seenIds) {
    while (seenIds.has(id)) id = makeId('blk');
    seenIds.add(id);
  }
  const kind = raw.kind === 'rest' ? 'rest' : 'focus';
  const blkState = kind === 'rest' ? 'inscribed' : (BLOCK_STATES.includes(raw.state) ? raw.state : 'inscribed');
  const plannedMin = clampInt(raw.plannedMin, 1, 240, kind === 'rest' ? 5 : 25);
  const isInscribed = blkState === 'inscribed';
  const endAt = isInscribed ? clampInt(raw.endAt, 0, Number.MAX_SAFE_INTEGER, 0) || null : null;
  const actualMin = isInscribed ? clampInt(raw.actualMin, 1, 240, plannedMin) : null;
  let startAt = isInscribed ? clampInt(raw.startAt, 0, Number.MAX_SAFE_INTEGER, 0) || null : null;
  if (isInscribed && endAt !== null && actualMin !== null) {
    if (startAt === null) startAt = Math.max(0, endAt - actualMin * 60000);
    else if (startAt > endAt) startAt = endAt;
  }
  const source = isInscribed
    ? (BLOCK_SOURCES.includes(raw.source) ? raw.source : 'timer')
    : null;
  const intent = String(raw.intent || '').trim().slice(0, 100);
  if (kind === 'rest') {
    return {
      id,
      kind: 'rest',
      state: 'inscribed',
      intent,
      plannedMin,
      startAt,
      endAt,
      actualMin,
      source: source || 'timer'
    };
  }
  const bucket = BLOCK_BUCKETS.includes(raw.bucket) ? raw.bucket : (blkState === 'bead' ? 'anytime' : null);
  const plannedStartMin = (raw.plannedStartMin !== null && raw.plannedStartMin !== undefined && raw.plannedStartMin !== '')
    ? clampInt(raw.plannedStartMin, 0, 1439, null)
    : null;
  return {
    id,
    kind: 'focus',
    state: blkState,
    goalId: String(raw.goalId || '').slice(0, 48),
    domainId: String(raw.domainId || '').slice(0, 48),
    intent,
    posture: raw.posture === 'standing' ? 'standing' : 'seated',
    bucket: blkState === 'bead' ? (bucket || 'anytime') : bucket,
    plannedStartMin,
    plannedMin,
    startAt,
    endAt,
    actualMin,
    source,
    rating: (isInscribed && isValidRating(raw.rating)) ? raw.rating : null,
    ref: sanitizeBlockRef(raw.ref)
  };
}

function sanitizeDay(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyDay();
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
  const seenBlkIds = new Set();
  const blocks = [];
  if (Array.isArray(raw.blocks)) {
    for (const item of raw.blocks.slice(0, MAX_BLOCKS_PER_DAY)) {
      const clean = sanitizeBlock(item, seenBlkIds);
      if (clean) blocks.push(clean);
    }
  }
  const floorLocked = sanitizeFloorLocked(raw.floorLocked);
  return {
    dayMode: DAY_MODES.includes(raw.dayMode) ? raw.dayMode : null,
    floorLocked,
    floorPinned: Boolean(raw.floorPinned && floorLocked !== null),
    napFree: typeof raw.napFree === 'boolean' ? raw.napFree : true,
    headline: typeof raw.headline === 'string' ? raw.headline.trim().slice(0, 300) : '',
    friction,
    blocks,
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

function sanitizeRecurrence(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const freq = (raw.freq === 'daily' || raw.freq === 'weekly' || raw.freq === 'monthly' || raw.freq === 'yearly') ? raw.freq : null;
  if (!freq) return null;
  const byWeekday = Array.isArray(raw.byWeekday)
    ? Array.from(new Set(raw.byWeekday.map((n) => clampInt(n, 0, 6, -1)).filter((n) => n >= 0 && n <= 6))).sort((a, b) => a - b)
    : [];
  const exDates = Array.isArray(raw.exDates)
    ? Array.from(new Set(raw.exDates.filter((d) => isValidIsoDate(d)).map(String))).slice(0, 200)
    : [];
  return {
    freq,
    interval: clampInt(raw.interval, 1, 12, 1),
    byWeekday,
    until: isValidIsoDate(raw.until) ? String(raw.until) : '',
    exDates
  };
}

function sanitizeCalendarEvent(raw, seenIds = null) {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim().slice(0, 80);
  if (!title || !isValidIsoDate(raw.startDate)) return null;
  let id = cleanSafeId(raw.id, '', 'evt');
  if (seenIds) {
    while (seenIds.has(id)) id = makeId('evt');
    seenIds.add(id);
  }
  const startDate = String(raw.startDate);
  const timeMode = CALENDAR_TIME_MODES.includes(raw.timeMode) ? raw.timeMode : 'interval';
  const rawEndDate = isValidIsoDate(raw.endDate) ? String(raw.endDate) : startDate;
  const endDate = timeMode === 'point'
    ? startDate
    : (rawEndDate < startDate ? startDate : rawEndDate);
  let startMin = null;
  let endMin = null;
  if (timeMode === 'point') {
    startMin = clampInt(raw.startMin, 0, 1439, 540);
  } else if (timeMode === 'interval') {
    startMin = clampInt(raw.startMin, 0, 1439, 540);
    const minEnd = startDate === endDate ? Math.min(1440, startMin + 1) : 1;
    endMin = clampInt(raw.endMin, minEnd, 1440, Math.min(1440, startMin + 60));
  }
  const goalId = (typeof raw.goalId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(raw.goalId)) ? raw.goalId : null;
  return {
    id,
    title,
    kind: CALENDAR_EVENT_KINDS.includes(raw.kind) ? raw.kind : 'anchor',
    timeMode,
    startDate,
    endDate,
    startMin,
    endMin,
    recurrence: sanitizeRecurrence(raw.recurrence),
    goalId,
    source: raw.source === 'ics' ? 'ics' : 'local',
    externalUid: (typeof raw.externalUid === 'string' && raw.externalUid.trim()) ? raw.externalUid.trim().slice(0, 128) : null,
    sourceTag: (typeof raw.sourceTag === 'string' && raw.sourceTag.trim()) ? raw.sourceTag.trim().slice(0, 64) : null,
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

function rankCalendarEvent(evt, todayKey = localDateKey()) {
  const localBoost = evt.source !== 'ics' ? 4 : 0;
  const activeBoost = (evt.recurrence || evt.endDate >= todayKey) ? 2 : 0;
  const goalBoost = evt.goalId ? 1 : 0;
  return localBoost + activeBoost + goalBoost;
}

function compareCalendarEventPriority(a, b, todayKey = localDateKey()) {
  return (rankCalendarEvent(b, todayKey) - rankCalendarEvent(a, todayKey))
    || b.endDate.localeCompare(a.endDate)
    || (b.updatedAt - a.updatedAt)
    || a.id.localeCompare(b.id);
}

function sanitizeCalendar(rawCalendar, cutoffMin = 0) {
  const out = {};
  if (!rawCalendar || typeof rawCalendar !== 'object') return out;
  const items = Array.isArray(rawCalendar) ? rawCalendar : Object.values(rawCalendar);
  const seen = new Set();
  const cleaned = [];
  for (const raw of items) {
    const clean = sanitizeCalendarEvent(raw, seen);
    if (clean) cleaned.push(clean);
  }
  if (cleaned.length > MAX_CALENDAR_EVENTS) {
    const todayKey = getLogicalDateKey(new Date(), cutoffMin);
    cleaned.sort((a, b) => compareCalendarEventPriority(a, b, todayKey));
    cleaned.length = MAX_CALENDAR_EVENTS;
  }
  for (const evt of cleaned) out[evt.id] = evt;
  return out;
}

function isValidNoteKey(key) {
  const str = String(key || '');
  return str === SCRATCH_KEY
    || /^domain:[a-zA-Z0-9_-]{1,48}$/.test(str)
    || /^goal:[a-zA-Z0-9_-]{1,48}$/.test(str)
    || (str.startsWith('diary:') && isValidIsoDate(str.slice(6)));
}

function sanitizeNote(key, raw) {
  if (!isValidNoteKey(key) || !raw || typeof raw !== 'object') return null;
  const body = typeof raw.body === 'string' ? raw.body.slice(0, NOTE_MAX_CHARS) : '';
  if (!body.trim()) return null;
  return {
    key,
    body,
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now())
  };
}

function sanitizeNotes(rawNotes) {
  const out = {};
  if (!rawNotes || typeof rawNotes !== 'object') return out;
  const entries = Array.isArray(rawNotes)
    ? rawNotes.map((r) => [r?.key, r])
    : Object.entries(rawNotes);
  const deduped = new Map();
  for (const [k, v] of entries) {
    const clean = sanitizeNote(k, v);
    if (clean) deduped.set(clean.key, clean);
  }
  const kept = Array.from(deduped.values());
  if (kept.length > MAX_NOTES) {
    kept.sort((a, b) => (b.updatedAt - a.updatedAt) || a.key.localeCompare(b.key));
    kept.length = MAX_NOTES;
  }
  for (const rec of kept) out[rec.key] = rec;
  return out;
}

function sanitizeDevicePrefs(raw, fallback = null) {
  const base = fallback || {
    theme: initialTheme(),
    grayscale: initialGrayscale(),
    textScale: initialTextScale(),
    chime: true,
    railState: 'auto',
    railModules: { posture: true, cues: true, sleep: true },
    designCraft: { atmosphere: true, veil: true }
  };
  const src = (raw && typeof raw === 'object') ? raw : {};
  return {
    theme: src.theme === 'dark' ? 'dark' : (src.theme === 'light' ? 'light' : base.theme),
    grayscale: typeof src.grayscale === 'boolean' ? src.grayscale : Boolean(base.grayscale),
    textScale: src.textScale !== undefined ? sanitizeTextScale(src.textScale) : sanitizeTextScale(base.textScale),
    chime: typeof src.chime === 'boolean' ? src.chime : Boolean(base.chime),
    railState: src.railState !== undefined ? sanitizeRailState(src.railState) : sanitizeRailState(base.railState),
    railModules: src.railModules !== undefined ? sanitizeRailModules(src.railModules) : sanitizeRailModules(base.railModules),
    designCraft: src.designCraft !== undefined ? sanitizeDesignCraft(src.designCraft) : sanitizeDesignCraft(base.designCraft)
  };
}

function sanitizeConfigMeta(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const floorUnit = sanitizeFloorUnit(src.floorUnit);
  const dayCutoffMin = sanitizeDayCutoff(src.dayCutoffMin);
  return {
    dayWindow: sanitizeDayWindow(src.dayWindow, dayCutoffMin),
    dayCutoffMin,
    focusMin: clampInt(src.focusMin, 1, 180, 25),
    restMin: clampInt(src.restMin, 1, 60, 5),
    autoRest: typeof src.autoRest === 'boolean' ? src.autoRest : true,
    timerEndBehavior: sanitizeTimerEndBehavior(src.timerEndBehavior),
    floorUnit,
    defaultRhythm: sanitizeRhythmProfile(src.defaultRhythm, floorUnit, false),
    seasons: sanitizeRhythmSeasons(src.seasons, floorUnit),
    restActivities: sanitizeRestActivities(src.restActivities),
    restRatingPrompt: typeof src.restRatingPrompt === 'boolean' ? src.restRatingPrompt : true,
    voice: src.voice === 'direct' ? 'direct' : 'calm',
    frictionRules: sanitizeFrictionRules(src.frictionRules)
  };
}

function sanitizeWorkspaceMeta(raw, goals) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const contextGoal = goals.find((g) => g.id === src.activeGoalContextId && g.status === 'active')
    || goals.find((g) => g.kind === 'goal' && g.status === 'active')
    || goals.find((g) => g.status === 'active')
    || goals[0];
  const activeDomains = contextGoal.domains.filter((d) => !d.archived);
  const chosenDomain = activeDomains.find((d) => d.id === src.activeDomainId) || activeDomains[0];
  return {
    activeGoalContextId: contextGoal.id,
    activeDomainId: chosenDomain.id
  };
}

function sanitizeLocalMeta(raw, restActivities = null, defaultPosture = 'seated') {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const restLen = Array.isArray(restActivities) && restActivities.length > 0 ? restActivities.length : REST_ACTIVITIES.length;
  const fallbackPosture = defaultPosture === 'standing' ? 'standing' : 'seated';
  return {
    lastBackupAt: clampInt(src.lastBackupAt, 0, Number.MAX_SAFE_INTEGER, 0),
    intentText: typeof src.intentText === 'string' ? src.intentText.slice(0, 100) : '',
    posture: src.posture === 'standing' ? 'standing' : (src.posture === 'seated' ? 'seated' : fallbackPosture),
    lastRestIdx: clampInt(src.lastRestIdx, 0, restLen - 1, 0)
  };
}

function sanitizeClockMeta(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  return {
    version: SCHEMA_VERSION,
    seq: clampInt(src.seq, 0, Number.MAX_SAFE_INTEGER, 0),
    updatedAt: clampInt(src.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    notesUpdatedAt: clampInt(src.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

function sanitizeState(raw) {
  const def = createDefaultState();
  if (!raw || typeof raw !== 'object') return def;

  const rawWs = (raw.workspace && typeof raw.workspace === 'object') ? raw.workspace : {};
  const { goals, activeGoalContextId } = sanitizeGoals(raw.goals, rawWs.activeGoalContextId);
  const clock = sanitizeClockMeta(raw.clock);
  const config = sanitizeConfigMeta(raw.config);
  const workspace = sanitizeWorkspaceMeta({ ...rawWs, activeGoalContextId }, goals);
  const ctxGoal = goals.find((g) => g.id === workspace.activeGoalContextId) || goals[0];
  const ctxDom = ctxGoal.domains.find((d) => d.id === workspace.activeDomainId) || ctxGoal.domains[0];
  const local = sanitizeLocalMeta(raw.local, config.restActivities, ctxDom?.defaultPosture || 'seated');
  const device = sanitizeDevicePrefs(raw.device, def.device);
  const days = {};
  if (raw.days && typeof raw.days === 'object') {
    for (const [k, v] of Object.entries(raw.days)) {
      if (isValidIsoDate(k)) days[k] = sanitizeDay(v);
    }
  }

  return {
    clock,
    config,
    workspace,
    local,
    device,
    goals,
    days,
    calendar: sanitizeCalendar(raw.calendar, config.dayCutoffMin)
  };
}

const isGoalTerminal = (g) => Boolean(g && (g.status === 'completed' || g.status === 'retired'));

function getBlockDayInterval(blk, dateKey, cutoffMin = 0) {
  if (!blk || (blk.kind !== 'focus' && blk.kind !== 'rest') || !isValidIsoDate(dateKey)) return null;
  const cut = sanitizeDayCutoff(cutoffMin);
  const maxEnd = 1440 + cut;
  if (blk.state === 'inscribed') {
    const dur = Math.max(1, Number(blk.actualMin) || 1);
    const endTs = (Number.isFinite(blk.endAt) && blk.endAt > 0) ? blk.endAt : null;
    const startTs = (Number.isFinite(blk.startAt) && blk.startAt > 0)
      ? blk.startAt
      : (endTs !== null ? endTs - dur * 60000 : null);
    if (startTs === null) return null;
    const rawStart = timestampToLocalDayMin(startTs, dateKey, cut);
    const rawEnd = endTs !== null ? timestampToLocalDayMin(endTs, dateKey, cut) : (rawStart !== null ? rawStart + dur : null);
    if (rawStart === null || rawEnd === null) return null;
    const startMin = Math.max(0, Math.min(maxEnd - 1, rawStart));
    const endMin = Math.max(startMin + 1, Math.min(maxEnd, rawEnd));
    return { startMin, endMin };
  }
  if (blk.state === 'anchored' && Number.isInteger(blk.plannedStartMin)) {
    const startMin = Math.max(0, Math.min(maxEnd - 1, toLogicalDayMin(blk.plannedStartMin, cut)));
    const dur = Math.max(1, Number(blk.plannedMin) || 25);
    const endMin = Math.min(maxEnd, startMin + dur);
    return { startMin, endMin };
  }
  return null;
}
