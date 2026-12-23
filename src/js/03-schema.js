/* =========================================================================
 * 2B. CANONICAL SCHEMA v3 DEFAULTS, SANITIZATION, RHYTHM PROFILES & SEASONS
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
  const resumeDate = parseIsoDate(rawPause.resumeDate) ? String(rawPause.resumeDate) : '';
  const note = typeof rawPause.note === 'string' ? rawPause.note.trim().slice(0, 160) : '';
  if (!pausedAt && !resumeDate && !note) return null;
  return { pausedAt: pausedAt || Date.now(), resumeDate, note };
}

function sanitizePattaSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const closedAt = clampInt(raw.closedAt, 0, Number.MAX_SAFE_INTEGER, 0);
  if (!closedAt) return null;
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
    closedAt,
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
    const startDate = parseIsoDate(p.startDate) ? String(p.startDate) : '';
    const rawEnd = parseIsoDate(p.endDate) ? String(p.endDate) : '';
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
    const startDate = parseIsoDate(cy.startDate) ? String(cy.startDate) : '';
    const rawEnd = parseIsoDate(cy.endDate) ? String(cy.endDate) : '';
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
    if (!name || !parseIsoDate(sn.startDate) || !parseIsoDate(sn.endDate)) continue;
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
    recoveryWins: 0,
    review: '',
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

const initialTheme = () => document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
const initialGrayscale = () => document.documentElement.classList.contains('grayscale-mode');
const initialTextScale = () => sanitizeTextScale(document.documentElement.getAttribute('data-text-scale') || 100);

function createDefaultState() {
  const goals = cloneGoals(STARTER_GOALS);
  return {
    version: SCHEMA_VERSION, seq: 0, updatedAt: 0,
    primaryGoalId: goals[0].id,
    activeTrackIds: [],
    activeGoalContextId: goals[0].id,
    activeDomainId: goals[0].domains[0].id,
    dayWindow: { ...DEFAULT_DAY_WINDOW },
    dayCutoffMin: 0,
    goals,
    focusMin: 25, restMin: 5, autoRest: true, timerEndBehavior: 'overtime',
    floorUnit: 'blocks', defaultRhythm: createDefaultRhythmProfile('blocks'), seasons: [],
    posture: goals[0].domains[0].defaultPosture, intentText: '',
    theme: initialTheme(),
    grayscale: initialGrayscale(), textScale: initialTextScale(), chime: true, lastRestIdx: 0, restActivities: null, restRatingPrompt: true,
    voice: 'calm', frictionRules: null, lastBackupAt: 0,
    railState: 'auto', railModules: { posture: true, cues: true, sleep: true },
    designCraft: { atmosphere: true, veil: true },
    days: {},
    calendar: {},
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

function sanitizeGoals(rawGoals, preferredPrimaryId, preferredTrackIds = [], preferredContextId = '') {
  const seenGoalIds = new Set();
  const seenDomIds = new Set();
  const out = [];
  if (Array.isArray(rawGoals)) {
    for (const raw of rawGoals.slice(0, MAX_GOALS)) {
      if (!raw || typeof raw !== 'object') continue;
      const name = String(raw.name || '').trim().slice(0, 48);
      if (!name) continue;
      const kind = raw.kind === 'track' ? 'track' : 'goal';
      let id = cleanSafeId(raw.id, '', kind);
      while (seenGoalIds.has(id)) id = makeId(kind);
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

      const status = GOAL_STATUSES.includes(raw.status) ? raw.status : 'planned';
      const createdAt = clampInt(raw.createdAt, 0, Number.MAX_SAFE_INTEGER, 0);
      const updatedAt = clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, createdAt);
      const startDate = parseIsoDate(raw.startDate) ? String(raw.startDate) : '';
      const targetDate = parseIsoDate(raw.targetDate) ? String(raw.targetDate) : '';
      const isTerminal = status === 'completed' || status === 'retired';

      out.push({
        id,
        kind,
        name,
        accentToken: sanitizeAccentToken(raw.accentToken, kind),
        status,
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
      });
    }
  }

  const goals = out.length > 0 ? out : cloneGoals(STARTER_GOALS);

  // Enforce v2 invariant: <= 1 active North Star Goal (primaryGoalId) + <= MAX_ACTIVE_TRACKS active Companion Tracks
  const openGoals = goals.filter((g) => g.kind === 'goal' && g.status !== 'completed' && g.status !== 'retired');
  let primaryGoal = openGoals.find((g) => g.id === preferredPrimaryId && g.status === 'active')
    || openGoals.find((g) => g.status === 'active')
    || null;

  for (const g of goals) {
    if (g.kind === 'goal' && g.status === 'active' && (!primaryGoal || g.id !== primaryGoal.id)) {
      g.status = 'paused';
    }
  }

  const prefTrackSet = new Set(Array.isArray(preferredTrackIds) ? preferredTrackIds : []);
  const activeTracks = [];
  for (const g of goals) {
    if (g.kind === 'track' && g.status === 'active' && prefTrackSet.has(g.id) && activeTracks.length < MAX_ACTIVE_TRACKS) {
      activeTracks.push(g);
    }
  }
  for (const g of goals) {
    if (g.kind === 'track' && g.status === 'active' && !activeTracks.includes(g)) {
      if (activeTracks.length < MAX_ACTIVE_TRACKS) activeTracks.push(g);
      else g.status = 'paused';
    }
  }

  if (!primaryGoal && activeTracks.length === 0) {
    const fallback = openGoals.find((g) => g.id === preferredPrimaryId)
      || openGoals.find((g) => g.id === preferredContextId)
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

  return {
    goals,
    primaryGoalId: primaryGoal ? primaryGoal.id : null,
    activeTrackIds: activeTracks.map((t) => t.id),
    activeGoalContextId
  };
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
  const blkState = BLOCK_STATES.includes(raw.state) ? raw.state : 'inscribed';
  const plannedMin = clampInt(raw.plannedMin, 1, 240, 25);
  const bucket = BLOCK_BUCKETS.includes(raw.bucket) ? raw.bucket : (blkState === 'bead' ? 'anytime' : null);
  const plannedStartMin = (raw.plannedStartMin !== null && raw.plannedStartMin !== undefined && raw.plannedStartMin !== '')
    ? clampInt(raw.plannedStartMin, 0, 1439, null)
    : null;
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
  const rec = {
    id,
    kind,
    state: blkState,
    goalId: String(raw.goalId || '').slice(0, 48),
    domainId: String(raw.domainId || '').slice(0, 48),
    intent: String(raw.intent || '').trim().slice(0, 100),
    posture: raw.posture === 'standing' ? 'standing' : 'seated',
    bucket: blkState === 'bead' ? (bucket || 'anytime') : bucket,
    plannedStartMin,
    plannedMin,
    startAt,
    endAt,
    actualMin,
    overtimeMin: isInscribed ? clampInt(raw.overtimeMin, 0, 240, 0) : 0,
    source,
    rating: (isInscribed && isValidRating(raw.rating)) ? raw.rating : null,
    ref: sanitizeBlockRef(raw.ref)
  };
  if (typeof raw.archivedLabel === 'string' && raw.archivedLabel.trim()) {
    rec.archivedLabel = raw.archivedLabel.trim().slice(0, 96);
  }
  return rec;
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
    recoveryWins: clampInt(raw.recoveryWins, 0, 50, 0),
    review: typeof raw.review === 'string' ? raw.review.trim().slice(0, 300) : '',
    friction,
    blocks,
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

function sanitizeRecurrence(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const freq = (raw.freq === 'daily' || raw.freq === 'weekly' || raw.freq === 'monthly') ? raw.freq : null;
  if (!freq) return null;
  const byWeekday = Array.isArray(raw.byWeekday)
    ? Array.from(new Set(raw.byWeekday.map((n) => clampInt(n, 0, 6, -1)).filter((n) => n >= 0 && n <= 6))).sort((a, b) => a - b)
    : [];
  const exDates = Array.isArray(raw.exDates)
    ? Array.from(new Set(raw.exDates.filter((d) => Boolean(parseIsoDate(d))).map(String))).slice(0, 200)
    : [];
  return {
    freq,
    interval: clampInt(raw.interval, 1, 12, 1),
    byWeekday,
    until: parseIsoDate(raw.until) ? String(raw.until) : '',
    exDates
  };
}

function sanitizeCalendarEvent(raw, seenIds = null) {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim().slice(0, 80);
  if (!title || !parseIsoDate(raw.startDate)) return null;
  let id = cleanSafeId(raw.id, '', 'evt');
  if (seenIds) {
    while (seenIds.has(id)) id = makeId('evt');
    seenIds.add(id);
  }
  const startDate = String(raw.startDate);
  const rawEndDate = parseIsoDate(raw.endDate) ? String(raw.endDate) : startDate;
  const endDate = rawEndDate < startDate ? startDate : rawEndDate;
  const allDay = Boolean(raw.allDay);
  let startMin = null;
  let endMin = null;
  if (!allDay) {
    startMin = clampInt(raw.startMin, 0, 1439, 540);
    const minEnd = startDate === endDate ? Math.min(1440, startMin + 1) : 1;
    endMin = clampInt(raw.endMin, minEnd, 1440, Math.min(1440, startMin + 60));
  }
  const goalId = (typeof raw.goalId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(raw.goalId)) ? raw.goalId : null;
  return {
    id,
    title,
    kind: CALENDAR_EVENT_KINDS.includes(raw.kind) ? raw.kind : 'anchor',
    allDay,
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

function sanitizeCalendar(rawCalendar) {
  const out = {};
  if (!rawCalendar || typeof rawCalendar !== 'object') return out;
  const items = Array.isArray(rawCalendar) ? rawCalendar : Object.values(rawCalendar);
  const seen = new Set();
  for (const raw of items) {
    if (seen.size >= MAX_CALENDAR_EVENTS) break;
    const clean = sanitizeCalendarEvent(raw, seen);
    if (clean) out[clean.id] = clean;
  }
  return out;
}

function isValidNoteKey(key) {
  const str = String(key || '');
  return str === SCRATCH_KEY
    || /^domain:[a-zA-Z0-9_-]{1,48}$/.test(str)
    || /^goal:[a-zA-Z0-9_-]{1,48}$/.test(str)
    || (/^diary:\d{4}-\d{2}-\d{2}$/.test(str) && Boolean(parseIsoDate(str.slice(6))));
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
  if (key.startsWith('domain:')) {
    rec.domainId = key.slice(7);
    if (typeof raw.goalId === 'string' && raw.goalId) rec.goalId = raw.goalId.slice(0, 48);
  } else if (key.startsWith('goal:')) {
    rec.goalId = key.slice(5);
  } else if (key.startsWith('diary:')) {
    rec.date = key.slice(6);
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
    if (count >= MAX_NOTES) break;
    const clean = sanitizeNote(k, v);
    if (clean) {
      if (!out[clean.key]) count += 1;
      out[clean.key] = clean;
    }
  }
  return out;
}

function sanitizeState(raw) {
  const def = createDefaultState();
  if (!raw || typeof raw !== 'object') return def;

  const { goals, primaryGoalId, activeTrackIds, activeGoalContextId } = sanitizeGoals(
    raw.goals,
    raw.primaryGoalId,
    raw.activeTrackIds,
    raw.activeGoalContextId
  );
  const contextGoal = goals.find((g) => g.id === activeGoalContextId) || goals[0];
  const activeDomains = contextGoal.domains.filter((d) => !d.archived);
  const chosenDomain = activeDomains.find((d) => d.id === raw.activeDomainId) || activeDomains[0];

  const floorUnit = sanitizeFloorUnit(raw.floorUnit);
  const defaultRhythm = sanitizeRhythmProfile(raw.defaultRhythm, floorUnit, false);
  const seasons = sanitizeRhythmSeasons(raw.seasons, floorUnit);
  const restActivities = sanitizeRestActivities(raw.restActivities);
  const restLen = restActivities ? restActivities.length : REST_ACTIVITIES.length;
  const days = {};
  if (raw.days && typeof raw.days === 'object') {
    for (const [k, v] of Object.entries(raw.days)) {
      if (parseIsoDate(k)) days[k] = sanitizeDay(v);
    }
  }

  return {
    version: SCHEMA_VERSION,
    seq: clampInt(raw.seq, 0, Number.MAX_SAFE_INTEGER, 0),
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    primaryGoalId,
    activeTrackIds,
    activeGoalContextId,
    activeDomainId: chosenDomain.id,
    dayWindow: sanitizeDayWindow(raw.dayWindow, raw.dayCutoffMin),
    dayCutoffMin: sanitizeDayCutoff(raw.dayCutoffMin),
    goals,
    focusMin: clampInt(raw.focusMin, 1, 180, def.focusMin),
    restMin: clampInt(raw.restMin, 1, 60, def.restMin),
    autoRest: typeof raw.autoRest === 'boolean' ? raw.autoRest : def.autoRest,
    timerEndBehavior: sanitizeTimerEndBehavior(raw.timerEndBehavior),
    floorUnit,
    defaultRhythm,
    seasons,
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
    calendar: sanitizeCalendar(raw.calendar),
    notes: sanitizeNotes(raw.notes)
  };
}
