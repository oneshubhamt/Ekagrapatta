/* =========================================================================
 * 2B-2. PURE v3 SELECTORS, RHYTHM RESOLUTION, DAY PROJECTION & SNAPSHOT SEAMS
 * ========================================================================= */
function getInscribedFocusBlocks(dayRec) {
  if (!dayRec || !Array.isArray(dayRec.blocks) || dayRec.blocks.length === 0) return [];
  return dayRec.blocks
    .filter((b) => b && b.kind === 'focus' && b.state === 'inscribed')
    .sort((a, b) => ((b.endAt || b.startAt || 0) - (a.endAt || a.startAt || 0)));
}

function getInscribedRestBlocks(dayRec) {
  if (!dayRec || !Array.isArray(dayRec.blocks) || dayRec.blocks.length === 0) return [];
  return dayRec.blocks
    .filter((b) => b && b.kind === 'rest' && b.state === 'inscribed')
    .sort((a, b) => ((a.startAt || a.endAt || 0) - (b.startAt || b.endAt || 0)));
}

function getUnscheduledBeads(dayRec) {
  if (!dayRec || !Array.isArray(dayRec.blocks) || dayRec.blocks.length === 0) return [];
  const order = (b) => {
    const idx = BLOCK_BUCKETS.indexOf(b.bucket);
    return idx >= 0 ? idx : 3;
  };
  return dayRec.blocks
    .filter((b) => b && b.kind === 'focus' && b.state === 'bead')
    .sort((a, b) => (order(a) - order(b)) || String(a.id).localeCompare(String(b.id)));
}

function getCurrentDayBucket(nowMs = Date.now(), cutoffMin = 0) {
  const dt = new Date(nowMs);
  const civilMin = dt.getHours() * 60 + dt.getMinutes();
  const cut = sanitizeDayCutoff(cutoffMin);
  if (cut > 0 && civilMin < cut) return 'evening';
  if (civilMin < 720) return 'morning';
  if (civilMin < 1020) return 'afternoon';
  return 'evening';
}

function getDaySummary(dayRec) {
  let blocks = 0;
  let focusMinutes = 0;
  let standingBlocks = 0;
  let partialBlocks = 0;
  let plannedCount = 0;
  let plannedMinutes = 0;
  if (dayRec && Array.isArray(dayRec.blocks)) {
    for (const b of dayRec.blocks) {
      if (!b || b.kind !== 'focus') continue;
      if (b.state === 'inscribed') {
        const mins = Math.max(0, Number(b.actualMin) || 0);
        focusMinutes += mins;
        if (b.source === 'partial') {
          partialBlocks += 1;
        } else {
          blocks += 1;
          if (b.posture === 'standing') standingBlocks += 1;
        }
      } else if (b.state === 'bead' || b.state === 'anchored') {
        plannedCount += 1;
        plannedMinutes += Math.max(0, Number(b.plannedMin) || 0);
      }
    }
  }
  return { blocks, focusMinutes, standingBlocks, partialBlocks, plannedCount, plannedMinutes };
}

function findRhythmSeasonForDate(s, dateKey) {
  if (!parseIsoDate(dateKey) || !Array.isArray(s?.seasons) || s.seasons.length === 0) return null;
  return s.seasons.find((sn) => sn && sn.startDate <= dateKey && sn.endDate >= dateKey) || null;
}

function computeScheduledModeFloor(profile, unit, mode) {
  const u = sanitizeFloorUnit(unit);
  const prof = profile || createDefaultRhythmProfile(u);
  const maxVal = u === 'minutes' ? 720 : 16;
  const minStd = u === 'minutes' ? 15 : 1;
  const std = snapFloorVal(prof.modes?.standard, u, minStd, DEFAULT_FLOOR_MODES[u].standard);
  if (mode === 'rest') return snapFloorVal(prof.modes?.rest, u, 0, DEFAULT_FLOOR_MODES[u].rest);
  if (prof.modeCalc === 'relative') {
    if (mode === 'light') {
      const off = snapOffsetVal(prof.offsets?.light, u, u === 'minutes' ? -360 : -15, 0, DEFAULT_FLOOR_OFFSETS[u].light);
      return Math.min(maxVal, Math.max(0, std + off));
    }
    if (mode === 'sprint') {
      const off = snapOffsetVal(prof.offsets?.sprint, u, 0, u === 'minutes' ? 360 : 15, DEFAULT_FLOOR_OFFSETS[u].sprint);
      return Math.min(maxVal, Math.max(minStd, std + off));
    }
    return std;
  }
  if (mode === 'light') return snapFloorVal(prof.modes?.light, u, 0, DEFAULT_FLOOR_MODES[u].light);
  if (mode === 'sprint') return snapFloorVal(prof.modes?.sprint, u, minStd, DEFAULT_FLOOR_MODES[u].sprint);
  return std;
}

function resolveDayRhythm(s, dateKey, rec = null) {
  const day = rec || s?.days?.[dateKey] || null;
  const season = findRhythmSeasonForDate(s, dateKey);
  const defUnit = sanitizeFloorUnit(s?.floorUnit);
  const defRhythm = s?.defaultRhythm || createDefaultRhythmProfile(defUnit);
  const profile = season || defRhythm;
  const scheduledUnit = season ? sanitizeFloorUnit(season.unit) : defUnit;

  const dt = parseIsoDate(dateKey);
  const dowKey = dt ? String(dt.getDay()) : '1';
  let mode = 'standard';
  let modeSource = 'week';
  if (day && DAY_MODES.includes(day.dayMode)) {
    mode = day.dayMode;
    modeSource = 'day';
  } else if (season?.week && DAY_MODES.includes(season.week[dowKey])) {
    mode = season.week[dowKey];
    modeSource = 'season';
  } else if (defRhythm.week && DAY_MODES.includes(defRhythm.week[dowKey])) {
    mode = defRhythm.week[dowKey];
    modeSource = 'week';
  }

  let floor = computeScheduledModeFloor(profile, scheduledUnit, mode);
  let unit = scheduledUnit;
  let isLocked = false;
  let isPinned = false;
  if (day && day.floorLocked && typeof day.floorLocked === 'object') {
    const cleanLock = sanitizeFloorLocked(day.floorLocked);
    if (cleanLock) {
      floor = cleanLock.value;
      unit = cleanLock.unit;
      isLocked = true;
      isPinned = Boolean(day.floorPinned);
    }
  }
  return {
    unit,
    floor,
    mode,
    modeSource,
    season,
    isLocked,
    isPinned,
    isZeroRest: mode === 'rest' && floor === 0
  };
}

function getDayFloorProgress(summary, rhythm) {
  const sum = summary || { blocks: 0, focusMinutes: 0 };
  const unit = rhythm?.unit === 'minutes' ? 'minutes' : 'blocks';
  const floor = Math.max(0, Number(rhythm?.floor) || 0);
  const done = unit === 'minutes' ? Math.max(0, Number(sum.focusMinutes) || 0) : Math.max(0, Number(sum.blocks) || 0);
  const met = floor > 0 && done >= floor;
  const pct = floor > 0 ? Math.min(100, Math.round((done / floor) * 100)) : 0;
  return { done, floor, unit, met, pct };
}

function isDayFloorMet(summary, rhythm) {
  return getDayFloorProgress(summary, rhythm).met;
}

function isDayRecordPristine(day) {
  if (!day || typeof day !== 'object') return true;
  if (day.dayMode !== null || day.floorLocked !== null || day.floorPinned) return false;
  if (day.napFree === false || (day.recoveryWins || 0) > 0 || Boolean(day.review)) return false;
  if (Array.isArray(day.blocks) && day.blocks.length > 0) return false;
  for (const v of Object.values(day.friction || {})) {
    if (v) return false;
  }
  return true;
}

const energyTideCache = { stateRef: null, seq: -1, todayIso: '', value: null };
function computeEnergyTide(s, todayIso = localDateKey()) {
  if (
    energyTideCache.stateRef === s
    && energyTideCache.seq === (s?.seq ?? -1)
    && energyTideCache.todayIso === todayIso
    && energyTideCache.value
  ) {
    return energyTideCache.value;
  }
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour, minutes: 0, blocks: 0, ratingSum: 0, ratingCount: 0, avgRating: null, intensity: 0
  }));
  let maxMinutes = 0;
  for (const [k, rec] of Object.entries(s?.days || {})) {
    if (!parseIsoDate(k) || k > todayIso || !rec || !Array.isArray(rec.blocks)) continue;
    for (const blk of rec.blocks) {
      if (!blk || blk.kind !== 'focus' || blk.state !== 'inscribed') continue;
      const hr = parseBlockHour(blk);
      if (hr === null) continue;
      const slot = hours[hr];
      const mins = Math.max(0, Number(blk.actualMin) || 0);
      slot.minutes += mins;
      if (blk.source !== 'partial') slot.blocks += 1;
      if (isValidRating(blk.rating)) {
        slot.ratingSum += blk.rating;
        slot.ratingCount += 1;
      }
      if (slot.minutes > maxMinutes) maxMinutes = slot.minutes;
    }
  }
  let peakHour = null;
  for (const slot of hours) {
    if (slot.ratingCount > 0) slot.avgRating = Math.round((slot.ratingSum / slot.ratingCount) * 10) / 10;
    slot.intensity = maxMinutes > 0 ? Math.round((slot.minutes / maxMinutes) * 100) / 100 : 0;
    if (slot.minutes > 0 && (peakHour === null || slot.minutes > hours[peakHour].minutes)) peakHour = slot.hour;
  }
  const result = { hours, maxMinutes, peakHour };
  energyTideCache.stateRef = s;
  energyTideCache.seq = s?.seq ?? -1;
  energyTideCache.todayIso = todayIso;
  energyTideCache.value = result;
  return result;
}

// Domain & Goal lookup helpers
const isGoalTerminal = (g) => Boolean(g && (g.status === 'completed' || g.status === 'retired'));
const getActiveGoal = (s = state) => s.goals.find((g) => g.id === s.activeGoalContextId)
  || s.goals.find((g) => g.id === s.primaryGoalId)
  || s.goals.find((g) => g.status === 'active')
  || s.goals[0];
const getActiveCompanionTracks = (s = state) => (Array.isArray(s?.activeTrackIds) ? s.activeTrackIds : [])
  .map((id) => s.goals.find((g) => g.id === id))
  .filter((g) => g && g.kind === 'track' && g.status === 'active');

function getActiveFocusGoalIds(s = state) {
  const ids = new Set();
  const active = getActiveGoal(s);
  if (active?.id) ids.add(active.id);
  if (s?.primaryGoalId && findGoalById(s.primaryGoalId, s)?.status === 'active') ids.add(s.primaryGoalId);
  for (const tr of getActiveCompanionTracks(s)) ids.add(tr.id);
  return ids;
}
const orderedGoalsList = (s = state) => [
  ...s.goals.filter((g) => g.status === 'active'),
  ...s.goals.filter((g) => g.status === 'planned' || g.status === 'paused'),
  ...s.goals.filter((g) => g.status === 'completed' || g.status === 'retired')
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
function resolveBlockLabels(blk, s = state, goalMap = null, domainMap = null) {
  const liveGoal = blk.goalId ? (goalMap ? goalMap.get(blk.goalId) : findGoalById(blk.goalId, s)) : null;
  const liveDom = (blk.goalId && blk.domainId)
    ? (domainMap ? domainMap.get(`${blk.goalId}::${blk.domainId}`) : findDomainById(blk.goalId, blk.domainId, s))
    : null;
  let fallbackGoal = 'Focus';
  let fallbackDom = 'Core Focus';
  if ((!liveGoal || !liveDom) && typeof blk.archivedLabel === 'string' && blk.archivedLabel) {
    const parts = blk.archivedLabel.split(' · ');
    if (parts[0]) fallbackGoal = parts[0];
    if (parts[1]) fallbackDom = parts[1];
  }
  return {
    liveGoal: liveGoal || null,
    goalName: liveGoal ? liveGoal.name : fallbackGoal,
    goalKind: liveGoal ? liveGoal.kind : 'goal',
    goalStatus: liveGoal ? liveGoal.status : 'retired',
    accentToken: liveGoal ? sanitizeAccentToken(liveGoal.accentToken, liveGoal.kind) : 'sage',
    domainName: liveDom ? liveDom.name : fallbackDom
  };
}
const domainNoteKey = (domainId) => `domain:${domainId}`;
const goalNoteKey = (goalId) => `goal:${goalId}`;
const diaryNoteKey = (dateKey) => `diary:${dateKey}`;

const pickNextRestIdx = (cur, s = state) => {
  const len = getRestActivities(s).length;
  return len <= 1 ? 0 : (cur + 1 + Math.floor(Math.random() * (len - 1))) % len;
};
const getDayReadOnly = (s, k) => s.days[k] || createEmptyDay();
const ensureDay = (s, k) => (s.days[k] ||= createEmptyDay());

function indexCalendarEventsByDate(s, startIso, endIso) {
  const map = new Map();
  if (!parseIsoDate(startIso) || !parseIsoDate(endIso) || endIso < startIso) return map;
  for (const evt of expandCalendarRange(s?.calendar, startIso, endIso)) {
    const evtEnd = evt.endDate || evt.startDate;
    let cur = evt.startDate < startIso ? startIso : evt.startDate;
    const lim = evtEnd > endIso ? endIso : evtEnd;
    for (let guard = 0; cur <= lim && guard < 400; guard += 1) {
      if (!map.has(cur)) map.set(cur, []);
      map.get(cur).push(evt);
      if (cur === lim) break;
      cur = dateKeyOffset(cur, 1);
    }
  }
  return map;
}

function getDayProjection(s, dateKey, precomputed = null) {
  const day = getDayReadOnly(s, dateKey);
  const summary = getDaySummary(day);
  const rhythm = resolveDayRhythm(s, dateKey, day);
  const prog = getDayFloorProgress(summary, rhythm);
  const inscribedBlocks = getInscribedFocusBlocks(day);
  const restBlocks = getInscribedRestBlocks(day);
  const unscheduledBlocks = getUnscheduledBeads(day);
  const plannedBlocks = Array.isArray(day.blocks)
    ? day.blocks.filter((b) => b && b.kind === 'focus' && (b.state === 'bead' || b.state === 'anchored'))
    : [];
  const events = Array.isArray(precomputed?.events)
    ? precomputed.events
    : expandCalendarRange(s?.calendar, dateKey, dateKey);
  const cues = Array.isArray(precomputed?.cues)
    ? precomputed.cues
    : getGoalPhaseHorizonMarkers(s, dateKey, dateKey);
  return {
    dateKey,
    day,
    rhythm,
    dayMode: rhythm.mode,
    floor: rhythm.floor,
    floorUnit: rhythm.unit,
    floorDone: prog.done,
    floorMet: prog.met,
    isZeroRest: rhythm.isZeroRest,
    summary,
    inscribedBlocks,
    restBlocks,
    unscheduledBlocks,
    plannedBlocks,
    events,
    cues
  };
}

function buildWorkspaceSnapshot(s, dateKey = localDateKey(), opts = {}) {
  const includePrivateText = Boolean(opts?.includePrivateText);
  const activeGoal = getActiveGoal(s);
  const companionTracks = (s?.activeTrackIds || [])
    .map((id) => findGoalById(id, s))
    .filter((g) => g && g.id !== activeGoal.id && g.status === 'active')
    .map((g) => ({ id: g.id, name: g.name, accentToken: g.accentToken }));
  const proj = getDayProjection(s, dateKey);
  const todaySnap = {
    dateKey,
    dayMode: proj.dayMode,
    floor: proj.floor,
    floorUnit: proj.floorUnit,
    seasonName: proj.rhythm.season ? proj.rhythm.season.name : null,
    summary: proj.summary,
    eventsCount: proj.events.length,
    cuesCount: proj.cues.length
  };
  if (includePrivateText && proj.day.review) todaySnap.review = proj.day.review;

  const blocks = proj.inscribedBlocks.map((b) => {
    const row = {
      id: b.id,
      goalId: b.goalId,
      domainId: b.domainId,
      startAt: b.startAt,
      endAt: b.endAt,
      actualMin: b.actualMin,
      plannedMin: b.plannedMin,
      posture: b.posture,
      source: b.source,
      rating: b.rating,
      ref: b.ref ? { ...b.ref } : null
    };
    if (includePrivateText && b.intent) row.intent = b.intent;
    return row;
  });

  const snap = {
    version: s.version,
    dateKey,
    activeGoal: {
      id: activeGoal.id,
      kind: activeGoal.kind,
      name: activeGoal.name,
      status: activeGoal.status,
      targetDate: activeGoal.targetDate || '',
      accentToken: activeGoal.accentToken
    },
    companionTracks,
    today: todaySnap,
    blocks,
    energyTide: computeEnergyTide(s, dateKey)
  };
  if (includePrivateText) {
    snap.notesCount = Object.values(s?.notes || {}).filter((n) => n && n.body && n.body.trim()).length;
  }
  return snap;
}

function getBlockDayInterval(blk, dateKey, cutoffMin = 0) {
  if (!blk || (blk.kind !== 'focus' && blk.kind !== 'rest') || !parseIsoDate(dateKey)) return null;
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

function getCrossMidnightSpillover(s, dateKey) {
  const dayDt = parseIsoDate(dateKey);
  if (!dayDt) return null;
  const prevKey = dateKeyOffset(dateKey, -1);
  const prevDay = s?.days?.[prevKey];
  const prevInscribed = getInscribedFocusBlocks(prevDay);
  if (prevInscribed.length === 0) return null;
  const latest = prevInscribed[0];
  const cut = sanitizeDayCutoff(s?.dayCutoffMin);
  if (cut > 0) dayDt.setHours(Math.floor(cut / 60), cut % 60, 0, 0);
  const dayStartMs = dayDt.getTime();
  if (!Number.isFinite(latest.endAt) || latest.endAt <= dayStartMs) return null;
  const overMin = Math.min(360, Math.max(1, Math.round((latest.endAt - dayStartMs) / 60000)));
  return { prevDateKey: prevKey, block: latest, startMin: cut, endMin: Math.min(1440 + cut, cut + overMin) };
}

function getCalendarEventDaySpan(evt, dateKey) {
  if (!evt || evt.allDay || !Number.isInteger(evt.startMin) || !Number.isInteger(evt.endMin)) return null;
  if (!parseIsoDate(dateKey) || !evt.startDate) return null;
  const endDate = evt.endDate || evt.startDate;
  if (evt.startDate > dateKey || endDate < dateKey) return null;
  const startMin = evt.startDate < dateKey ? 0 : Math.max(0, Math.min(1439, evt.startMin));
  const endMin = endDate > dateKey ? 1440 : Math.max(0, Math.min(1440, evt.endMin));
  if (endMin <= startMin) return null;
  return { startMin, endMin };
}

function getDaylineEventSpans(s, dateKey, proj = null) {
  const cut = sanitizeDayCutoff(s?.dayCutoffMin);
  const spans = [];
  const todayEvts = Array.isArray(proj?.events)
    ? proj.events
    : expandCalendarRange(s?.calendar, dateKey, dateKey);
  for (const evt of todayEvts) {
    const span = getCalendarEventDaySpan(evt, dateKey);
    if (!span) continue;
    const startMin = cut > 0 ? Math.max(cut, span.startMin) : span.startMin;
    if (span.endMin > startMin) spans.push({ evt, startMin, endMin: span.endMin });
  }
  if (cut > 0 && parseIsoDate(dateKey)) {
    const nextKey = dateKeyOffset(dateKey, 1);
    for (const evt of expandCalendarRange(s?.calendar, nextKey, nextKey)) {
      const nextSpan = getCalendarEventDaySpan(evt, nextKey);
      if (!nextSpan || nextSpan.startMin >= cut) continue;
      const clippedEnd = Math.min(cut, nextSpan.endMin);
      if (clippedEnd > nextSpan.startMin) {
        spans.push({ evt, startMin: 1440 + nextSpan.startMin, endMin: 1440 + clippedEnd });
      }
    }
  }
  return spans;
}

function computeEffectiveDayWindow(s, dateKey, proj, liveSeg = null, spillover = null, nowMin = null) {
  const cut = sanitizeDayCutoff(s?.dayCutoffMin);
  const maxEnd = 1440 + cut;
  const baseWin = sanitizeDayWindow(s?.dayWindow, cut);
  let startMin = baseWin.dayStartMin;
  let endMin = baseWin.dayEndMin;
  const includeRange = (a, b) => {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    if (a < startMin) startMin = Math.max(0, Math.floor(a / 60) * 60);
    if (b > endMin) endMin = Math.min(maxEnd, Math.ceil(b / 60) * 60);
  };
  for (const blk of (proj?.inscribedBlocks || [])) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) includeRange(iv.startMin, iv.endMin);
  }
  for (const blk of (proj?.restBlocks || [])) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) includeRange(iv.startMin, iv.endMin);
  }
  for (const blk of (proj?.plannedBlocks || [])) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) includeRange(iv.startMin, iv.endMin);
  }
  for (const span of getDaylineEventSpans(s, dateKey, proj)) {
    includeRange(span.startMin, span.endMin);
  }
  if (liveSeg) includeRange(liveSeg.startMin, liveSeg.endMin);
  if (spillover) includeRange(spillover.startMin, spillover.endMin);
  if (Number.isFinite(nowMin)) {
    includeRange(Math.max(0, Math.min(maxEnd - 1, nowMin)), Math.min(maxEnd, Math.max(1, nowMin + 1)));
  }
  if (endMin - startMin < 60) endMin = Math.min(maxEnd, startMin + 60);
  return { startMin, endMin };
}

const GOAL_STATUS_META = {
  active: { key: 'active', badgeClass: 'is-active', glyph: '●', label: 'Active' },
  planned: { key: 'planned', badgeClass: 'is-planned', glyph: '○', label: 'Planned' },
  paused: { key: 'paused', badgeClass: 'is-paused', glyph: '❚❚', label: 'Paused' },
  completed: { key: 'completed', badgeClass: 'is-completed', glyph: '✓', label: 'Completed' },
  retired: { key: 'retired', badgeClass: 'is-retired', glyph: '—', label: 'Retired' }
};

function getGoalStatusMeta(status) {
  return GOAL_STATUS_META[status] || GOAL_STATUS_META.planned;
}

function computeGoalCompletionStats(s, goal) {
  if (!goal || !goal.id) {
    return { totalMinutes: 0, totalBlocks: 0, activeDays: 0, peakHour: null, topDomains: [], referencedBlocks: 0, referencedDomainIds: new Set() };
  }
  const goalId = goal.id;
  const domNames = new Map((goal.domains || []).map((d) => [d.id, d.name]));
  const domMins = new Map();
  const hourMins = new Array(24).fill(0);
  const activeDayKeys = new Set();
  const referencedDomainIds = new Set();
  let totalMinutes = 0;
  let totalBlocks = 0;
  let referencedBlocks = 0;

  for (const [dateKey, day] of Object.entries(s?.days || {})) {
    if (!day || !Array.isArray(day.blocks)) continue;
    for (const blk of day.blocks) {
      if (!blk || blk.goalId !== goalId) continue;
      referencedBlocks += 1;
      if (blk.domainId) referencedDomainIds.add(blk.domainId);
      if (blk.kind !== 'focus' || blk.state !== 'inscribed') continue;
      const mins = Math.max(0, Number(blk.actualMin) || 0);
      totalMinutes += mins;
      if (blk.source !== 'partial') totalBlocks += 1;
      activeDayKeys.add(dateKey);
      const hr = parseBlockHour(blk);
      if (hr !== null) hourMins[hr] += mins;
      if (blk.domainId) domMins.set(blk.domainId, (domMins.get(blk.domainId) || 0) + mins);
    }
  }

  let peakHour = null;
  for (let h = 0; h < 24; h += 1) {
    if (hourMins[h] > 0 && (peakHour === null || hourMins[h] > hourMins[peakHour])) peakHour = h;
  }

  const topDomains = Array.from(domMins.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([id, minutes]) => ({ id, name: domNames.get(id) || 'Core Focus', minutes }));

  return {
    totalMinutes,
    totalBlocks,
    activeDays: activeDayKeys.size,
    peakHour,
    topDomains,
    referencedBlocks,
    referencedDomainIds
  };
}

function getActiveTrackCycle(track) {
  if (!track || track.kind !== 'track' || !Array.isArray(track.cycles) || track.cycles.length === 0) return null;
  return track.cycles.find((cy) => cy && cy.status === 'active') || null;
}

function computeCycleStats(s, track, cycle, todayIso = activeDateKey) {
  if (!track || !track.id || !cycle) {
    return { totalMinutes: 0, totalBlocks: 0, activeDays: 0, peakHour: null, topDomains: [], weekDays: 0, weekBlocks: 0 };
  }
  const startBound = parseIsoDate(cycle.startDate) ? cycle.startDate : '';
  const endBound = parseIsoDate(cycle.endDate) ? cycle.endDate : '';
  const dt = parseIsoDate(todayIso) || new Date();
  const dowMon = (dt.getDay() + 6) % 7;
  const wkStart = localDateKey(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - dowMon));
  const wkEnd = dateKeyOffset(wkStart, 6);

  const domNames = new Map((track.domains || []).map((d) => [d.id, d.name]));
  const domMins = new Map();
  const hourMins = new Array(24).fill(0);
  const activeDayKeys = new Set();
  const weekDayKeys = new Set();
  let totalMinutes = 0;
  let totalBlocks = 0;
  let weekBlocks = 0;

  for (const [dateKey, day] of Object.entries(s?.days || {})) {
    if (!parseIsoDate(dateKey) || !day || !Array.isArray(day.blocks)) continue;
    const inCycle = (!startBound || dateKey >= startBound) && (!endBound || dateKey <= endBound);
    const inWeek = dateKey >= wkStart && dateKey <= wkEnd && (!startBound || dateKey >= startBound) && (!endBound || dateKey <= endBound);
    if (!inCycle && !inWeek) continue;
    for (const blk of day.blocks) {
      if (!blk || blk.goalId !== track.id || blk.kind !== 'focus' || blk.state !== 'inscribed') continue;
      const mins = Math.max(0, Number(blk.actualMin) || 0);
      if (inCycle) {
        totalMinutes += mins;
        if (blk.source !== 'partial') totalBlocks += 1;
        activeDayKeys.add(dateKey);
        const hr = parseBlockHour(blk);
        if (hr !== null) hourMins[hr] += mins;
        if (blk.domainId) domMins.set(blk.domainId, (domMins.get(blk.domainId) || 0) + mins);
      }
      if (inWeek) {
        weekDayKeys.add(dateKey);
        if (blk.source !== 'partial') weekBlocks += 1;
      }
    }
  }
  let peakHour = null;
  for (let h = 0; h < 24; h += 1) {
    if (hourMins[h] > 0 && (peakHour === null || hourMins[h] > hourMins[peakHour])) peakHour = h;
  }
  const topDomains = Array.from(domMins.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([id, minutes]) => ({ id, name: domNames.get(id) || 'Core Focus', minutes }));

  return {
    totalMinutes,
    totalBlocks,
    activeDays: activeDayKeys.size,
    peakHour,
    topDomains,
    weekDays: weekDayKeys.size,
    weekBlocks
  };
}

function findLastTouchedDomainForGoal(s, goal) {
  if (!goal || !Array.isArray(goal.domains) || goal.domains.length === 0) return null;
  const domIds = new Set(goal.domains.map((d) => d.id));
  const sortedDates = Object.keys(s?.days || {}).filter((k) => parseIsoDate(k)).sort().reverse();
  for (const dk of sortedDates) {
    const blocks = getInscribedFocusBlocks(s.days[dk]);
    for (const blk of blocks) {
      if (blk.goalId === goal.id && blk.domainId && domIds.has(blk.domainId)) {
        return goal.domains.find((d) => d.id === blk.domainId) || null;
      }
    }
  }
  const withNote = goal.domains.find((d) => !d.archived && Boolean(s?.notes?.[domainNoteKey(d.id)]?.body?.trim()))
    || goal.domains.find((d) => Boolean(s?.notes?.[domainNoteKey(d.id)]?.body?.trim()));
  if (withNote) return withNote;
  return getActiveDomains(goal)[0] || goal.domains[0] || null;
}

function getCompletedArchivePlates(s = state) {
  const plates = [];
  for (const g of (s?.goals || [])) {
    const accentToken = sanitizeAccentToken(g.accentToken, g.kind);
    if (g.kind === 'goal' && g.status === 'completed') {
      const snap = g.pattaSnapshot || computeGoalCompletionStats(s, g);
      plates.push({
        id: `plate_goal_${g.id}`,
        kind: 'goal',
        goalId: g.id,
        title: g.name,
        subtitle: 'Completed Goal',
        accentToken,
        closedAt: snap.closedAt || g.closedAt || g.updatedAt || 0,
        snapshot: {
          closedAt: snap.closedAt || g.closedAt || 0,
          totalMinutes: snap.totalMinutes || 0,
          totalBlocks: snap.totalBlocks || 0,
          activeDays: snap.activeDays || 0,
          peakHour: snap.peakHour ?? null,
          topDomains: Array.isArray(snap.topDomains) ? snap.topDomains : [],
          reflection: snap.reflection || ''
        }
      });
    }
    if (g.kind === 'track' && Array.isArray(g.cycles)) {
      for (const cy of g.cycles) {
        if (!cy || cy.status !== 'closed' || !cy.pattaSnapshot) continue;
        plates.push({
          id: `plate_cycle_${g.id}_${cy.id}`,
          kind: 'cycle',
          goalId: g.id,
          cycleId: cy.id,
          title: `${g.name} · ${cy.name}`,
          subtitle: `Closed Track Cycle (${cy.weeklyTargetDays}d/wk · ${cy.weeklyTargetBlocks} blk/wk)`,
          accentToken,
          closedAt: cy.pattaSnapshot.closedAt || g.updatedAt || 0,
          snapshot: cy.pattaSnapshot
        });
      }
    }
  }
  plates.sort((a, b) => (b.closedAt - a.closedAt) || a.title.localeCompare(b.title));
  return plates;
}

function getWarmPauseCuesForDate(s, dateKey, todayIso = activeDateKey) {
  if (!parseIsoDate(dateKey)) return [];
  const cues = [];
  for (const g of (s?.goals || [])) {
    if (!g || g.status !== 'paused' || !g.pauseState?.resumeDate) continue;
    const rd = g.pauseState.resumeDate;
    const matchesExact = rd === dateKey;
    const matchesDueToday = dateKey === todayIso && rd < todayIso;
    if (!matchesExact && !matchesDueToday) continue;
    const lastDom = findLastTouchedDomainForGoal(s, g);
    cues.push({
      goalId: g.id,
      goalName: g.name,
      kind: g.kind,
      accentToken: sanitizeAccentToken(g.accentToken, g.kind),
      resumeDate: rd,
      isOverdueDue: matchesDueToday,
      note: g.pauseState.note || '',
      lastDomainId: lastDom?.id || '',
      lastDomainName: lastDom?.name || ''
    });
  }
  return cues;
}

function getCurrentGoalPhase(goal, dateKey = localDateKey()) {
  if (!goal || goal.kind !== 'goal' || !Array.isArray(goal.phases) || goal.phases.length === 0) return null;
  for (let i = 0; i < goal.phases.length; i += 1) {
    const p = goal.phases[i];
    if (!p) continue;
    const afterStart = !p.startDate || p.startDate <= dateKey;
    const beforeEnd = !p.endDate || p.endDate >= dateKey;
    if ((p.startDate || p.endDate) && afterStart && beforeEnd) {
      return { phase: p, index: i, total: goal.phases.length };
    }
  }
  return null;
}

function getGoalPhaseHorizonMarkers(s, startIso, endIso) {
  const markers = [];
  if (!parseIsoDate(startIso) || !parseIsoDate(endIso) || endIso < startIso) return markers;
  for (const g of (s?.goals || [])) {
    if (isGoalTerminal(g)) continue;
    const accentToken = sanitizeAccentToken(g.accentToken, g.kind);
    if (g.targetDate && g.targetDate >= startIso && g.targetDate <= endIso) {
      markers.push({ dateKey: g.targetDate, kind: 'target', goalId: g.id, goalName: g.name, accentToken, label: g.name });
    }
    if (g.status === 'paused' && g.pauseState?.resumeDate && g.pauseState.resumeDate >= startIso && g.pauseState.resumeDate <= endIso) {
      markers.push({ dateKey: g.pauseState.resumeDate, kind: 'resume', goalId: g.id, goalName: g.name, accentToken, label: g.name, pauseNote: g.pauseState.note || '' });
    }
    if (g.kind === 'goal' && Array.isArray(g.phases)) {
      for (const p of g.phases) {
        if (p.startDate && p.startDate >= startIso && p.startDate <= endIso) {
          markers.push({ dateKey: p.startDate, kind: 'phase', edge: 'start', goalId: g.id, goalName: g.name, accentToken, phaseId: p.id, label: p.name });
        }
        if (p.endDate && p.endDate !== p.startDate && p.endDate >= startIso && p.endDate <= endIso) {
          markers.push({ dateKey: p.endDate, kind: 'phase', edge: 'end', goalId: g.id, goalName: g.name, accentToken, phaseId: p.id, label: p.name });
        }
      }
    }
  }
  markers.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.kind.localeCompare(b.kind));
  return markers;
}
