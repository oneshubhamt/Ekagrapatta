/* =========================================================================
 * 2B-2. PURE v5 SELECTORS, RHYTHM RESOLUTION, DAY PROJECTION & SNAPSHOT SEAMS
 * ========================================================================= */
const BUCKET_ORDER_MAP = { morning: 0, afternoon: 1, evening: 2, anytime: 3 };
const getBucketOrder = (b) => BUCKET_ORDER_MAP[b?.bucket] ?? 3;
const cmpInscribedDesc = (a, b) => ((b.endAt || b.startAt || 0) - (a.endAt || a.startAt || 0));
const cmpRestAsc = (a, b) => ((a.startAt || a.endAt || 0) - (b.startAt || b.endAt || 0));
const cmpBeadOrder = (a, b) => (getBucketOrder(a) - getBucketOrder(b)) || String(a.id).localeCompare(String(b.id));

function getInscribedFocusBlocks(dayRec) {
  if (!dayRec || !Array.isArray(dayRec.blocks) || dayRec.blocks.length === 0) return [];
  const out = [];
  for (const b of dayRec.blocks) {
    if (b && b.kind === 'focus' && b.state === 'inscribed') out.push(b);
  }
  if (out.length > 1) out.sort(cmpInscribedDesc);
  return out;
}

function getUnscheduledBeads(dayRec) {
  if (!dayRec || !Array.isArray(dayRec.blocks) || dayRec.blocks.length === 0) return [];
  const out = [];
  for (const b of dayRec.blocks) {
    if (b && b.kind === 'focus' && b.state === 'bead') out.push(b);
  }
  if (out.length > 1) out.sort(cmpBeadOrder);
  return out;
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

function summarizeDayBlocks(dayRec, collectLists = false) {
  let blocks = 0;
  let focusMinutes = 0;
  let standingBlocks = 0;
  let partialBlocks = 0;
  let recoveryWins = 0;
  let plannedCount = 0;
  let plannedMinutes = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  const inscribedBlocks = collectLists ? [] : null;
  const restBlocks = collectLists ? [] : null;
  const unscheduledBlocks = collectLists ? [] : null;
  const plannedBlocks = collectLists ? [] : null;
  if (dayRec && Array.isArray(dayRec.blocks) && dayRec.blocks.length > 0) {
    for (const b of dayRec.blocks) {
      if (!b) continue;
      if (b.kind === 'focus') {
        if (b.state === 'inscribed') {
          if (collectLists) inscribedBlocks.push(b);
          const mins = Math.max(0, Number(b.actualMin) || 0);
          focusMinutes += mins;
          if (isValidRating(b.rating)) {
            ratingSum += b.rating;
            ratingCount += 1;
          }
          if (b.source === 'partial') {
            partialBlocks += 1;
          } else {
            blocks += 1;
            if (b.posture === 'standing') standingBlocks += 1;
            if (b.source === 'recovery') recoveryWins += 1;
          }
        } else if (b.state === 'bead' || b.state === 'anchored') {
          if (collectLists) {
            plannedBlocks.push(b);
            if (b.state === 'bead') unscheduledBlocks.push(b);
          }
          plannedCount += 1;
          plannedMinutes += Math.max(0, Number(b.plannedMin) || 0);
        }
      } else if (collectLists && b.kind === 'rest' && b.state === 'inscribed') {
        restBlocks.push(b);
      }
    }
    if (collectLists) {
      if (inscribedBlocks.length > 1) inscribedBlocks.sort(cmpInscribedDesc);
      if (restBlocks.length > 1) restBlocks.sort(cmpRestAsc);
      if (unscheduledBlocks.length > 1) unscheduledBlocks.sort(cmpBeadOrder);
    }
  }
  const avgRating = ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null;
  const summary = { blocks, focusMinutes, standingBlocks, partialBlocks, recoveryWins, plannedCount, plannedMinutes, avgRating };
  return collectLists
    ? { summary, inscribedBlocks, restBlocks, unscheduledBlocks, plannedBlocks }
    : { summary };
}

function getDaySummary(dayRec) {
  return summarizeDayBlocks(dayRec, false).summary;
}

function findRhythmSeasonForDate(s, dateKey) {
  if (!isValidIsoDate(dateKey) || !Array.isArray(s?.config?.seasons) || s.config.seasons.length === 0) return null;
  return s.config.seasons.find((sn) => sn && sn.startDate <= dateKey && sn.endDate >= dateKey) || null;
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
  const defUnit = sanitizeFloorUnit(s?.config?.floorUnit);
  const defRhythm = s?.config?.defaultRhythm || createDefaultRhythmProfile(defUnit);
  const profile = season || defRhythm;
  const scheduledUnit = season ? sanitizeFloorUnit(season.unit) : defUnit;

  const dowKey = isValidIsoDate(dateKey) ? String(getCivilWeekday(dateKey)) : '1';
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
  if (day.napFree === false || Boolean(day.headline)) return false;
  if (Array.isArray(day.blocks) && day.blocks.length > 0) return false;
  for (const v of Object.values(day.friction || {})) {
    if (v) return false;
  }
  return true;
}

const energyTideCache = { stateRef: null, rev: -1, dayCount: -1, todayIso: '', value: null };
function computeEnergyTide(s, todayIso = localDateKey()) {
  const daysObj = s?.days || {};
  const dayCount = Object.keys(daysObj).length;
  const isLiveState = typeof state !== 'undefined' && s === state && typeof storage !== 'undefined';
  const rev = isLiveState ? storage.getRev('days') : (s?.clock?.seq ?? -1);
  if (
    energyTideCache.stateRef === s
    && energyTideCache.rev === rev
    && energyTideCache.dayCount === dayCount
    && energyTideCache.todayIso === todayIso
    && energyTideCache.value
  ) {
    return energyTideCache.value;
  }
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour, minutes: 0, blocks: 0, ratingSum: 0, ratingCount: 0, avgRating: null, intensity: 0
  }));
  let maxMinutes = 0;
  const startKey = isValidIsoDate(todayIso) ? dateKeyOffset(todayIso, -(ENERGY_TIDE_WINDOW_DAYS - 1)) : '';
  for (const [k, rec] of Object.entries(daysObj)) {
    if (!isValidIsoDate(k) || k > todayIso || (startKey && k < startKey) || !rec || !Array.isArray(rec.blocks)) continue;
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
  energyTideCache.rev = rev;
  energyTideCache.dayCount = dayCount;
  energyTideCache.todayIso = todayIso;
  energyTideCache.value = result;
  return result;
}

// Domain & Goal lookup helpers (goal.status === 'active' is the sole source of truth)
const isGoalTerminal = (g) => Boolean(g && (g.status === 'completed' || g.status === 'retired'));
const getPrimaryGoal = (s = state) => s.goals.find((g) => g.kind === 'goal' && g.status === 'active') || null;
const getActiveGoal = (s = state) => s.goals.find((g) => g.id === s.workspace.activeGoalContextId)
  || getPrimaryGoal(s)
  || s.goals.find((g) => g.status === 'active')
  || s.goals[0];
const getActiveCompanionTracks = (s = state) => (Array.isArray(s?.goals) ? s.goals : [])
  .filter((g) => g && g.kind === 'track' && g.status === 'active')
  .slice(0, MAX_ACTIVE_TRACKS);

function getActiveFocusGoalIds(s = state) {
  const ids = new Set();
  const active = getActiveGoal(s);
  if (active?.id) ids.add(active.id);
  const pri = getPrimaryGoal(s);
  if (pri?.id) ids.add(pri.id);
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
  return open.find((d) => d.id === s.workspace.activeDomainId) || open[0];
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
  return {
    liveGoal: liveGoal || null,
    goalName: liveGoal ? liveGoal.name : 'Focus',
    goalKind: liveGoal ? liveGoal.kind : 'goal',
    goalStatus: liveGoal ? liveGoal.status : 'retired',
    accentToken: liveGoal ? sanitizeAccentToken(liveGoal.accentToken, liveGoal.kind) : 'sage',
    domainName: liveDom ? liveDom.name : 'Core Focus'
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
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso) || endIso < startIso) return map;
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
  const { summary, inscribedBlocks, restBlocks, unscheduledBlocks, plannedBlocks } = summarizeDayBlocks(day, true);
  const rhythm = resolveDayRhythm(s, dateKey, day);
  const prog = getDayFloorProgress(summary, rhythm);
  const events = Array.isArray(precomputed?.events)
    ? precomputed.events
    : expandCalendarRange(s?.calendar, dateKey, dateKey);
  const baseCues = Array.isArray(precomputed?.cues)
    ? precomputed.cues
    : getGoalPhaseHorizonMarkers(s, dateKey, dateKey);
  const pointCues = [];
  for (const evt of events) {
    if (!evt || evt.timeMode !== 'point' || !Number.isInteger(evt.startMin)) continue;
    const g = evt.goalId ? findGoalById(evt.goalId, s) : null;
    pointCues.push({
      id: evt.id,
      dateKey,
      kind: 'point',
      timeMin: evt.startMin,
      goalId: g ? g.id : null,
      goalName: g ? g.name : '',
      accentToken: g ? sanitizeAccentToken(g.accentToken, g.kind) : 'slate',
      label: evt.title,
      evtKind: evt.kind
    });
  }
  const cues = pointCues.length > 0 ? [...baseCues, ...pointCues] : baseCues;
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
  const companionTracks = getActiveCompanionTracks(s)
    .filter((g) => g.id !== activeGoal.id)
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
  if (includePrivateText && proj.day.headline) todaySnap.headline = proj.day.headline;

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
    version: s.clock.version,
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
    snap.notesCount = s === state
      ? noteRepo.listKeys().length
      : (opts?.notes ? Object.values(opts.notes).filter((n) => n && n.body && n.body.trim()).length : 0);
  }
  return snap;
}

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

function getCrossMidnightSpillover(s, dateKey) {
  const dayDt = parseIsoDate(dateKey);
  if (!dayDt) return null;
  const prevKey = dateKeyOffset(dateKey, -1);
  const prevDay = s?.days?.[prevKey];
  const prevInscribed = getInscribedFocusBlocks(prevDay);
  if (prevInscribed.length === 0) return null;
  const latest = prevInscribed[0];
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  if (cut > 0) dayDt.setHours(Math.floor(cut / 60), cut % 60, 0, 0);
  const dayStartMs = dayDt.getTime();
  if (!Number.isFinite(latest.endAt) || latest.endAt <= dayStartMs) return null;
  const overMin = Math.min(360, Math.max(1, Math.round((latest.endAt - dayStartMs) / 60000)));
  return { prevDateKey: prevKey, block: latest, startMin: cut, endMin: Math.min(1440 + cut, cut + overMin) };
}

function getCalendarEventDaySpan(evt, dateKey) {
  if (!evt || evt.timeMode !== 'interval' || !Number.isInteger(evt.startMin) || !Number.isInteger(evt.endMin)) return null;
  if (!isValidIsoDate(dateKey) || !evt.startDate) return null;
  const endDate = evt.endDate || evt.startDate;
  if (evt.startDate > dateKey || endDate < dateKey) return null;
  const startMin = evt.startDate < dateKey ? 0 : Math.max(0, Math.min(1439, evt.startMin));
  const endMin = endDate > dateKey ? 1440 : Math.max(0, Math.min(1440, evt.endMin));
  if (endMin <= startMin) return null;
  return { startMin, endMin };
}

function getDaylineEventSpans(s, dateKey, proj = null) {
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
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
  if (cut > 0 && isValidIsoDate(dateKey)) {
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

function getDaylinePointMarkers(s, dateKey, proj = null) {
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  const points = [];
  const pushPoint = (evt, timeMin) => {
    const g = evt.goalId ? findGoalById(evt.goalId, s) : null;
    points.push({
      evt,
      timeMin,
      accentToken: g ? sanitizeAccentToken(g.accentToken, g.kind) : 'slate',
      goalName: g ? g.name : ''
    });
  };
  const todayEvts = Array.isArray(proj?.events)
    ? proj.events
    : expandCalendarRange(s?.calendar, dateKey, dateKey);
  for (const evt of todayEvts) {
    if (!evt || evt.timeMode !== 'point' || !Number.isInteger(evt.startMin)) continue;
    if (cut > 0 && evt.startMin < cut) continue;
    pushPoint(evt, evt.startMin);
  }
  if (cut > 0 && isValidIsoDate(dateKey)) {
    const nextKey = dateKeyOffset(dateKey, 1);
    for (const evt of expandCalendarRange(s?.calendar, nextKey, nextKey)) {
      if (!evt || evt.timeMode !== 'point' || !Number.isInteger(evt.startMin)) continue;
      if (evt.startMin >= cut) continue;
      pushPoint(evt, 1440 + evt.startMin);
    }
  }
  points.sort((a, b) => (a.timeMin - b.timeMin) || String(a.evt.id).localeCompare(String(b.evt.id)));
  return points;
}

function computeEffectiveDayWindow(s, dateKey, proj, liveSeg = null, spillover = null, nowMin = null) {
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  const maxEnd = 1440 + cut;
  const baseWin = sanitizeDayWindow(s?.config?.dayWindow, cut);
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
  for (const pt of getDaylinePointMarkers(s, dateKey, proj)) {
    includeRange(pt.timeMin, Math.min(maxEnd, pt.timeMin + 1));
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

const goalCompletionCache = { stateRef: null, daysRef: null, daysRev: -1, goalsRev: -1, dayCount: -1, byGoal: new Map() };

function computeGoalCompletionStats(s, goal) {
  if (!goal || !goal.id) {
    return { totalMinutes: 0, totalBlocks: 0, activeDays: 0, peakHour: null, topDomains: [], referencedBlocks: 0, referencedDomainIds: new Set() };
  }
  const daysObj = s?.days || {};
  const dayCount = Object.keys(daysObj).length;
  const isLiveState = typeof state !== 'undefined' && s === state && typeof storage !== 'undefined';
  const daysRev = isLiveState ? storage.getRev('days') : (s?.clock?.seq ?? -1);
  const goalsRev = isLiveState ? storage.getRev('goals') : (s?.clock?.seq ?? -1);
  if (
    goalCompletionCache.stateRef !== s
    || goalCompletionCache.daysRef !== daysObj
    || goalCompletionCache.daysRev !== daysRev
    || goalCompletionCache.goalsRev !== goalsRev
    || goalCompletionCache.dayCount !== dayCount
  ) {
    goalCompletionCache.stateRef = s;
    goalCompletionCache.daysRef = daysObj;
    goalCompletionCache.daysRev = daysRev;
    goalCompletionCache.goalsRev = goalsRev;
    goalCompletionCache.dayCount = dayCount;
    goalCompletionCache.byGoal.clear();
  }
  const goalId = goal.id;
  const domSig = (goal.domains || []).map((d) => `${d.id}:${d.name}`).join('|');
  const cached = goalCompletionCache.byGoal.get(goalId);
  if (cached && cached.domSig === domSig) return cached.stats;

  const domNames = new Map((goal.domains || []).map((d) => [d.id, d.name]));
  const domMins = new Map();
  const hourMins = new Array(24).fill(0);
  const activeDayKeys = new Set();
  const referencedDomainIds = new Set();
  let totalMinutes = 0;
  let totalBlocks = 0;
  let referencedBlocks = 0;

  for (const [dateKey, day] of Object.entries(daysObj)) {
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

  const stats = {
    totalMinutes,
    totalBlocks,
    activeDays: activeDayKeys.size,
    peakHour,
    topDomains,
    referencedBlocks,
    referencedDomainIds
  };
  goalCompletionCache.byGoal.set(goalId, { domSig, stats });
  return stats;
}

function getActiveTrackCycle(track) {
  if (!track || track.kind !== 'track' || !Array.isArray(track.cycles) || track.cycles.length === 0) return null;
  return track.cycles.find((cy) => cy && cy.status === 'active') || null;
}

function countTrackWeekDays(s, trackId, cycle, todayIso = activeDateKey) {
  if (!trackId || !cycle) return 0;
  const daysObj = s?.days;
  if (!daysObj) return 0;
  const startBound = isValidIsoDate(cycle.startDate) ? cycle.startDate : '';
  const endBound = isValidIsoDate(cycle.endDate) ? cycle.endDate : '';
  const todayDn = civilDayNumber(todayIso) ?? civilDayNumber(localDateKey());
  const wkStartDn = getMondayDayNum(todayDn);
  let weekDays = 0;
  for (let i = 0; i < 7; i += 1) {
    const dk = dayNumToIso(wkStartDn + i);
    if ((startBound && dk < startBound) || (endBound && dk > endBound)) continue;
    const blocks = daysObj[dk]?.blocks;
    if (!Array.isArray(blocks) || blocks.length === 0) continue;
    for (let j = 0; j < blocks.length; j += 1) {
      const blk = blocks[j];
      if (blk && blk.goalId === trackId && blk.kind === 'focus' && blk.state === 'inscribed') {
        weekDays += 1;
        break;
      }
    }
  }
  return weekDays;
}

function computeCycleStats(s, track, cycle, todayIso = activeDateKey) {
  if (!track || !track.id || !cycle) {
    return { totalMinutes: 0, totalBlocks: 0, activeDays: 0, peakHour: null, topDomains: [], weekDays: 0, weekBlocks: 0 };
  }
  const startBound = isValidIsoDate(cycle.startDate) ? cycle.startDate : '';
  const endBound = isValidIsoDate(cycle.endDate) ? cycle.endDate : '';
  const todayDn = civilDayNumber(todayIso) ?? civilDayNumber(localDateKey());
  const wkStartDn = getMondayDayNum(todayDn);
  const wkStart = dayNumToIso(wkStartDn);
  const wkEnd = dayNumToIso(wkStartDn + 6);

  const domNames = new Map((track.domains || []).map((d) => [d.id, d.name]));
  const domMins = new Map();
  const hourMins = new Array(24).fill(0);
  const activeDayKeys = new Set();
  const weekDayKeys = new Set();
  let totalMinutes = 0;
  let totalBlocks = 0;
  let weekBlocks = 0;

  for (const [dateKey, day] of Object.entries(s?.days || {})) {
    if (!isValidIsoDate(dateKey) || !day || !Array.isArray(day.blocks)) continue;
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
  const domById = new Map(goal.domains.map((d) => [d.id, d]));
  let bestDate = '';
  let bestTs = -1;
  let bestDomId = '';
  for (const [dk, rec] of Object.entries(s?.days || {})) {
    if (!rec || !Array.isArray(rec.blocks) || rec.blocks.length === 0) continue;
    if (bestDate && dk < bestDate) continue;
    if (!isValidIsoDate(dk)) continue;
    for (const blk of rec.blocks) {
      if (!blk || blk.kind !== 'focus' || blk.state !== 'inscribed') continue;
      if (blk.goalId !== goal.id || !blk.domainId || !domById.has(blk.domainId)) continue;
      const ts = blk.endAt || blk.startAt || 0;
      if (dk > bestDate || ts > bestTs) {
        bestDate = dk;
        bestTs = ts;
        bestDomId = blk.domainId;
      }
    }
  }
  if (bestDomId) return domById.get(bestDomId) || null;
  const hasDomNote = (d) => (s === state ? noteRepo.hasKey(domainNoteKey(d.id)) : false);
  const withNote = goal.domains.find((d) => !d.archived && hasDomNote(d))
    || goal.domains.find((d) => hasDomNote(d));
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
        closedAt: g.closedAt || g.updatedAt || 0,
        snapshot: {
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
          closedAt: cy.closedAt || g.updatedAt || 0,
          snapshot: cy.pattaSnapshot
        });
      }
    }
  }
  plates.sort((a, b) => (b.closedAt - a.closedAt) || a.title.localeCompare(b.title));
  return plates;
}

function getWarmPauseCuesForDate(s, dateKey, todayIso = activeDateKey) {
  if (!isValidIsoDate(dateKey)) return [];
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
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso) || endIso < startIso) return markers;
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
