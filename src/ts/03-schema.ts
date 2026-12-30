/* =========================================================================
 * 2B. CANONICAL SCHEMA v6 DEFAULTS, SANITIZATION, RHYTHM PROFILES & SEASONS
 * ========================================================================= */
import {
  BLOCK_BUCKETS,
  BLOCK_SOURCES,
  BLOCK_STATES,
  CALENDAR_EVENT_KINDS,
  CALENDAR_TIME_MODES,
  CALM_FRICTION_RULES,
  DAY_MODES,
  DEFAULT_DAY_WINDOW,
  DEFAULT_DOMAIN_ID,
  DEFAULT_FLOOR_MODES,
  DEFAULT_FLOOR_OFFSETS,
  DEFAULT_GOAL_ID,
  DEFAULT_RHYTHM_WEEK,
  DESIGN_CRAFT_KEYS,
  DIRECT_FRICTION_RULES,
  GOAL_ACCENT_TOKENS,
  GOAL_STATUSES,
  MAX_ACTIVE_TRACKS,
  MAX_BLOCKS_PER_DAY,
  MAX_CALENDAR_EVENTS,
  MAX_CYCLES_PER_TRACK,
  MAX_DAY_CUTOFF_MIN,
  MAX_DOMAINS_PER_GOAL,
  MAX_FRICTION_RULES,
  MAX_GOALS,
  MAX_NOTES,
  MAX_PHASES_PER_GOAL,
  MAX_REST_ACTIVITIES,
  MAX_RHYTHM_SEASONS,
  NOTE_MAX_CHARS,
  REST_ACTIVITIES,
  SCHEMA_VERSION,
  SCRATCH_KEY,
  STARTER_GOALS,
  TEXT_SCALES,
  WEEKDAYS
} from './01-constants';
import {
  ENTITY_ID_MAX_LEN,
  assertNever,
  clampInt,
  getLogicalDateKey,
  isOneOf,
  isReadonlyArray,
  isRecord,
  isValidEntityId,
  isValidIsoDate,
  isValidRating,
  localDateKey,
  makeId,
  parseEntityId,
  timestampToLocalDayMin,
  toLogicalDayMin
} from './02a-utils-pure';
import type {
  AccentToken,
  Block,
  BlockBucket,
  BlockId,
  BlockRef,
  BlockSource,
  BlockState,
  CalendarEvent,
  CalendarEventKind,
  CalendarMap,
  CalendarTimeMode,
  CycleId,
  DayRecord,
  DayWindow,
  DaysMap,
  DeepReadonly,
  DefaultRhythmProfile,
  DesignCraft,
  DevicePrefs,
  DomainId,
  DomainRecord,
  EventId,
  FloorLocked,
  FloorUnit,
  FrictionMap,
  FrictionRule,
  GoalId,
  GoalItem,
  GoalKind,
  GoalPhase,
  GoalRecord,
  GoalStatus,
  IsoDateKey,
  MetaClock,
  MetaConfig,
  MetaLocal,
  MetaWorkspace,
  ModeCalcType,
  NoteKey,
  NoteRecord,
  NotesMap,
  PattaSnapshot,
  PattaSnapshotDomain,
  PauseState,
  PhaseId,
  Posture,
  RailModules,
  RailState,
  ReadonlyBlock,
  ReadonlyCalendarEvent,
  ReadonlyGoalRecord,
  ReadonlyRhythmSeason,
  ReadonlyWorkspaceState,
  RecurrenceRule,
  RestActivity,
  RestActivityId,
  RhythmProfile,
  RhythmSeason,
  RhythmWeek,
  RuleId,
  SeasonId,
  StarterGoalSeed,
  TextScale,
  TimerEndBehavior,
  TrackCycle,
  TrackItem,
  WorkspaceState
} from './types/index';

export function defaultAccentForKind(kind: GoalKind): AccentToken {
  return kind === 'track' ? 'slate' : 'sage';
}

export function sanitizeAccentToken(raw: unknown, kind: GoalKind = 'goal'): AccentToken {
  return isOneOf(GOAL_ACCENT_TOKENS, raw) ? raw : defaultAccentForKind(kind);
}

function sanitizePauseState(rawPause: unknown): PauseState | null {
  if (!isRecord(rawPause)) return null;
  const pausedAt = clampInt(rawPause['pausedAt'], 0, Number.MAX_SAFE_INTEGER, 0);
  const resumeDate: IsoDateKey | null = isValidIsoDate(rawPause['resumeDate']) ? rawPause['resumeDate'] : null;
  const note = typeof rawPause['note'] === 'string' ? rawPause['note'].trim().slice(0, 160) : '';
  if (!pausedAt && !resumeDate && !note) return null;
  return { pausedAt: pausedAt || Date.now(), resumeDate, note };
}

function sanitizePattaSnapshot(raw: unknown): PattaSnapshot | null {
  if (!isRecord(raw)) return null;
  const topDomains: PattaSnapshotDomain[] = Array.isArray(raw['topDomains'])
    ? raw['topDomains'].filter(isRecord).slice(0, 8).map((d) => ({
        id: cleanSafeId(d['id'], '', 'dom'),
        name: String(d['name'] || 'Core Focus').trim().slice(0, 40) || 'Core Focus',
        minutes: clampInt(d['minutes'], 0, Number.MAX_SAFE_INTEGER, 0)
      }))
    : [];
  const peakHour = (raw['peakHour'] !== null && raw['peakHour'] !== undefined && raw['peakHour'] !== '')
    ? clampInt(raw['peakHour'], 0, 23, null)
    : null;
  return {
    totalMinutes: clampInt(raw['totalMinutes'], 0, Number.MAX_SAFE_INTEGER, 0),
    totalBlocks: clampInt(raw['totalBlocks'], 0, Number.MAX_SAFE_INTEGER, 0),
    activeDays: clampInt(raw['activeDays'], 0, 100000, 0),
    peakHour,
    topDomains,
    reflection: typeof raw['reflection'] === 'string' ? raw['reflection'].trim().slice(0, 500) : ''
  };
}

function sanitizeGoalPhases(rawPhases: unknown): GoalPhase[] {
  if (!Array.isArray(rawPhases)) return [];
  const seen = new Set<string>();
  const out: GoalPhase[] = [];
  for (const p of rawPhases.slice(0, MAX_PHASES_PER_GOAL)) {
    if (!isRecord(p)) continue;
    const name = String(p['name'] || '').trim().slice(0, 48);
    if (!name) continue;
    let id = cleanSafeId(p['id'], '', 'phs');
    while (seen.has(id)) id = makeId('phs');
    seen.add(id);
    const startDate: IsoDateKey | null = isValidIsoDate(p['startDate']) ? p['startDate'] : null;
    const rawEnd: IsoDateKey | null = isValidIsoDate(p['endDate']) ? p['endDate'] : null;
    const endDate = (startDate && rawEnd && rawEnd < startDate) ? startDate : rawEnd;
    out.push({
      id,
      name,
      startDate,
      endDate,
      focusNote: typeof p['focusNote'] === 'string' ? p['focusNote'].trim().slice(0, 160) : ''
    });
  }
  return out;
}

function sanitizeTrackCycles(rawCycles: unknown): TrackCycle[] {
  if (!Array.isArray(rawCycles)) return [];
  const seen = new Set<string>();
  const out: TrackCycle[] = [];
  for (const cy of rawCycles.slice(0, MAX_CYCLES_PER_TRACK)) {
    if (!isRecord(cy)) continue;
    const name = String(cy['name'] || '').trim().slice(0, 48);
    if (!name) continue;
    let id = cleanSafeId(cy['id'], '', 'cyc');
    while (seen.has(id)) id = makeId('cyc');
    seen.add(id);
    const startDate: IsoDateKey | null = isValidIsoDate(cy['startDate']) ? cy['startDate'] : null;
    const rawEnd: IsoDateKey | null = isValidIsoDate(cy['endDate']) ? cy['endDate'] : null;
    const endDate = (startDate && rawEnd && rawEnd < startDate) ? startDate : rawEnd;
    const status = cy['status'] === 'closed' ? 'closed' : 'active';
    out.push({
      id,
      name,
      startDate,
      endDate,
      weeklyTargetDays: clampInt(cy['weeklyTargetDays'], 1, 7, 4),
      weeklyTargetBlocks: clampInt(cy['weeklyTargetBlocks'], 1, 112, 16),
      status,
      closedAt: status === 'closed' ? clampInt(cy['closedAt'], 0, Number.MAX_SAFE_INTEGER, null) : null,
      pattaSnapshot: status === 'closed' ? sanitizePattaSnapshot(cy['pattaSnapshot']) : null
    });
  }
  return out;
}

export function cloneGoal(g: ReadonlyGoalRecord | StarterGoalSeed): GoalRecord {
  const status: GoalStatus = isOneOf(GOAL_STATUSES, g.status) ? g.status : 'planned';
  const domains: DomainRecord[] = g.domains.map((d) => ({
    id: d.id,
    name: d.name,
    defaultPosture: d.defaultPosture === 'standing' ? 'standing' : 'seated',
    archived: Boolean(d.archived)
  }));
  const base = {
    id: g.id,
    name: g.name,
    accentToken: sanitizeAccentToken(g.accentToken, g.kind),
    status,
    sortOrder: clampInt(g.sortOrder, 0, 100000, 0),
    createdAt: clampInt('createdAt' in g ? g.createdAt : 0, 0, Number.MAX_SAFE_INTEGER, 0),
    startDate: g.startDate ?? null,
    targetDate: g.targetDate ?? null,
    tentative: g.tentative || '',
    pauseState: g.pauseState ? { ...g.pauseState } : null,
    closedAt: g.closedAt ? clampInt(g.closedAt, 0, Number.MAX_SAFE_INTEGER, null) : null,
    updatedAt: clampInt('updatedAt' in g ? g.updatedAt : 0, 0, Number.MAX_SAFE_INTEGER, 0),
    domains,
    pattaSnapshot: g.pattaSnapshot ? {
      ...g.pattaSnapshot,
      topDomains: g.pattaSnapshot.topDomains.map((d) => ({ ...d }))
    } : null
  };
  switch (g.kind) {
    case 'track': {
      const cycles: TrackCycle[] = isReadonlyArray(g.cycles) ? Array.from(g.cycles, (cy) => ({
        ...cy,
        pattaSnapshot: cy.pattaSnapshot ? {
          ...cy.pattaSnapshot,
          topDomains: Array.from(cy.pattaSnapshot.topDomains, (d) => ({ ...d }))
        } : null
      })) : [];
      const track: TrackItem = { ...base, kind: 'track', phases: [], cycles };
      return track;
    }
    case 'goal': {
      const phases: GoalPhase[] = isReadonlyArray(g.phases) ? Array.from(g.phases, (p) => ({ ...p })) : [];
      const goal: GoalItem = { ...base, kind: 'goal', phases, cycles: [] };
      return goal;
    }
    default:
      return assertNever(g, 'GoalRecord kind');
  }
}

export function cloneGoals(list: readonly (ReadonlyGoalRecord | StarterGoalSeed)[]): GoalRecord[] {
  return list.map(cloneGoal);
}

export function cloneCalendarEvent(evt: ReadonlyCalendarEvent): CalendarEvent {
  const recurrence: RecurrenceRule | null = evt.recurrence ? {
    ...evt.recurrence,
    byWeekday: [...evt.recurrence.byWeekday],
    exDates: [...evt.recurrence.exDates]
  } : null;
  switch (evt.timeMode) {
    case 'interval':
      return { ...evt, recurrence };
    case 'point':
      return { ...evt, recurrence };
    case 'allDay':
      return { ...evt, recurrence };
    default:
      return assertNever(evt, 'CalendarEvent timeMode');
  }
}

export function sanitizeDayCutoff(raw: unknown): number {
  return clampInt(raw, 0, MAX_DAY_CUTOFF_MIN, 0);
}

export function sanitizeDayWindow(raw: unknown, cutoffMin: number | null | undefined = 0): DayWindow {
  const src = isRecord(raw) ? raw : {};
  const cut = sanitizeDayCutoff(cutoffMin);
  const maxEnd = 1440 + cut;
  const maxStart = Math.min(1380, maxEnd - 60);
  const fallbackStart = Math.max(cut, Math.min(maxStart, DEFAULT_DAY_WINDOW.dayStartMin));
  const dayStartMin = clampInt(src['dayStartMin'], cut, maxStart, fallbackStart);
  const minEnd = Math.min(maxEnd, dayStartMin + 60);
  const fallbackEnd = Math.min(maxEnd, Math.max(minEnd, DEFAULT_DAY_WINDOW.dayEndMin));
  const dayEndMin = clampInt(src['dayEndMin'], minEnd, maxEnd, fallbackEnd);
  return { dayStartMin, dayEndMin };
}

export function sanitizeFloorUnit(raw: unknown): FloorUnit {
  return raw === 'minutes' ? 'minutes' : 'blocks';
}

export function sanitizeModeCalc(raw: unknown): ModeCalcType {
  return raw === 'relative' ? 'relative' : 'explicit';
}

function snapSteppedVal(raw: unknown, unit: FloorUnit, minVal: number, maxVal: number, fallback: number): number;
function snapSteppedVal(raw: unknown, unit: FloorUnit, minVal: number, maxVal: number, fallback: null): number | null;
function snapSteppedVal(raw: unknown, unit: FloorUnit, minVal: number, maxVal: number, fallback: number | null): number | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const stepped = unit === 'minutes' ? Math.round(n / 15) * 15 : Math.round(n);
  return Math.min(maxVal, Math.max(minVal, stepped));
}

export function snapFloorVal(raw: unknown, unit: FloorUnit, minVal: number, fallback: number): number;
export function snapFloorVal(raw: unknown, unit: FloorUnit, minVal: number, fallback: null): number | null;
export function snapFloorVal(raw: unknown, unit: FloorUnit, minVal: number, fallback: number | null): number | null;
export function snapFloorVal(raw: unknown, unit: FloorUnit, minVal: number, fallback: number | null): number | null {
  const maxVal = unit === 'minutes' ? 720 : 16;
  return fallback === null
    ? snapSteppedVal(raw, unit, minVal, maxVal, null)
    : snapSteppedVal(raw, unit, minVal, maxVal, fallback);
}

export function snapOffsetVal(raw: unknown, unit: FloorUnit, minVal: number, maxVal: number, fallback: number): number {
  return snapSteppedVal(raw, unit, minVal, maxVal, fallback);
}

function sanitizeRhythmWeek(raw: unknown, allowNull?: false): RhythmWeek;
function sanitizeRhythmWeek(raw: unknown, allowNull: true): RhythmWeek | null;
function sanitizeRhythmWeek(raw: unknown, allowNull: boolean): RhythmWeek | null;
function sanitizeRhythmWeek(raw: unknown, allowNull = false): RhythmWeek | null {
  if (allowNull && (raw === null || raw === undefined)) return null;
  const src = isRecord(raw) ? raw : {};
  const out: RhythmWeek = { ...DEFAULT_RHYTHM_WEEK };
  for (const wd of WEEKDAYS) {
    const val = src[wd.key];
    out[wd.key] = isOneOf(DAY_MODES, val) ? val : 'standard';
  }
  return out;
}

export function createDefaultRhythmProfile(unit: FloorUnit = 'blocks'): DefaultRhythmProfile {
  const u = sanitizeFloorUnit(unit);
  return {
    modeCalc: 'explicit',
    modes: { ...DEFAULT_FLOOR_MODES[u] },
    offsets: { ...DEFAULT_FLOOR_OFFSETS[u] },
    week: { ...DEFAULT_RHYTHM_WEEK }
  };
}

export function sanitizeRhythmProfile(raw: unknown, unit?: FloorUnit, allowNullWeek?: false): DefaultRhythmProfile;
export function sanitizeRhythmProfile(raw: unknown, unit: FloorUnit, allowNullWeek: true): RhythmProfile;
export function sanitizeRhythmProfile(raw: unknown, unit: FloorUnit, allowNullWeek: boolean): RhythmProfile;
export function sanitizeRhythmProfile(raw: unknown, unit: FloorUnit = 'blocks', allowNullWeek = false): RhythmProfile {
  const u = sanitizeFloorUnit(unit);
  const src = isRecord(raw) ? raw : {};
  const rawModes = isRecord(src['modes']) ? src['modes'] : {};
  const rawOffsets = isRecord(src['offsets']) ? src['offsets'] : {};
  const defM = DEFAULT_FLOOR_MODES[u];
  const defO = DEFAULT_FLOOR_OFFSETS[u];
  const maxVal = u === 'minutes' ? 720 : 16;
  const minStd = u === 'minutes' ? 15 : 1;
  const standard = snapFloorVal(rawModes['standard'], u, minStd, defM.standard);
  const minLightOff = Math.max(u === 'minutes' ? -360 : -15, -standard);
  const maxSprintOff = Math.min(u === 'minutes' ? 360 : 15, maxVal - standard);
  const modes = {
    rest: snapFloorVal(rawModes['rest'], u, 0, defM.rest),
    light: snapFloorVal(rawModes['light'], u, 0, defM.light),
    standard,
    sprint: snapFloorVal(rawModes['sprint'], u, minStd, defM.sprint)
  };
  const offsets = {
    light: snapOffsetVal(rawOffsets['light'], u, minLightOff, 0, Math.max(minLightOff, defO.light)),
    sprint: snapOffsetVal(rawOffsets['sprint'], u, 0, maxSprintOff, Math.min(maxSprintOff, defO.sprint))
  };
  const modeCalc = sanitizeModeCalc(src['modeCalc']);
  if (allowNullWeek) {
    return { modeCalc, modes, offsets, week: sanitizeRhythmWeek(src['week'], true) };
  }
  return { modeCalc, modes, offsets, week: sanitizeRhythmWeek(src['week'], false) };
}

export function cloneRhythmProfile(p: DeepReadonly<RhythmProfile> | null | undefined, requireWeek: true): DefaultRhythmProfile;
export function cloneRhythmProfile(p: DeepReadonly<RhythmProfile> | null | undefined, requireWeek?: false): RhythmProfile;
export function cloneRhythmProfile(p: DeepReadonly<RhythmProfile> | null | undefined, requireWeek: boolean): RhythmProfile;
export function cloneRhythmProfile(p: DeepReadonly<RhythmProfile> | null | undefined, requireWeek = false): RhythmProfile {
  return {
    modeCalc: sanitizeModeCalc(p?.modeCalc),
    modes: { ...(p?.modes || DEFAULT_FLOOR_MODES.blocks) },
    offsets: { ...(p?.offsets || DEFAULT_FLOOR_OFFSETS.blocks) },
    week: p?.week ? { ...p.week } : (requireWeek ? { ...DEFAULT_RHYTHM_WEEK } : null)
  };
}

export function sanitizeRhythmSeasons(rawSeasons: unknown, fallbackUnit: FloorUnit = 'blocks'): RhythmSeason[] {
  if (!Array.isArray(rawSeasons)) return [];
  const seenIds = new Set<string>();
  const parsed: RhythmSeason[] = [];
  for (const sn of rawSeasons.slice(0, MAX_RHYTHM_SEASONS)) {
    if (!isRecord(sn)) continue;
    const name = String(sn['name'] || '').trim().slice(0, 48);
    if (!name || !isValidIsoDate(sn['startDate']) || !isValidIsoDate(sn['endDate'])) continue;
    const startDate: IsoDateKey = sn['startDate'];
    const endDate: IsoDateKey = sn['endDate'] < startDate ? startDate : sn['endDate'];
    let id = cleanSafeId(sn['id'], '', 'sea');
    while (seenIds.has(id)) id = makeId('sea');
    seenIds.add(id);
    const unit = sn['unit'] ? sanitizeFloorUnit(sn['unit']) : sanitizeFloorUnit(fallbackUnit);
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
      note: typeof sn['note'] === 'string' ? sn['note'].trim().slice(0, 160) : ''
    });
  }
  parsed.sort((a, b) => (a.startDate === b.startDate ? a.endDate.localeCompare(b.endDate) : a.startDate.localeCompare(b.startDate)));
  const out: RhythmSeason[] = [];
  for (const sea of parsed) {
    const prev = out[out.length - 1];
    if (prev && sea.startDate <= prev.endDate) continue;
    out.push(sea);
  }
  return out;
}

export function cloneRhythmSeasons(list: readonly ReadonlyRhythmSeason[] | null | undefined): RhythmSeason[] {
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

export function sanitizeFloorLocked(raw: unknown): FloorLocked | null {
  if (!isRecord(raw)) return null;
  const unit = sanitizeFloorUnit(raw['unit']);
  const value = snapFloorVal(raw['value'], unit, 0, null);
  return value === null ? null : { value, unit };
}

export function createEmptyDay(): DayRecord {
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

export function sanitizeTextScale(raw: unknown): TextScale {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 100;
  let best: TextScale = 100;
  let bestDiff = Infinity;
  for (const s of TEXT_SCALES) {
    const diff = Math.abs(s - n);
    if (diff < bestDiff) { best = s; bestDiff = diff; }
  }
  return best;
}

export function createDefaultState(deviceFallback: Partial<DevicePrefs> | null = null): WorkspaceState {
  const goals = cloneGoals(STARTER_GOALS);
  const firstGoal = goals[0];
  const firstDom = firstGoal?.domains[0];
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
      activeGoalContextId: firstGoal ? firstGoal.id : DEFAULT_GOAL_ID,
      activeDomainId: firstDom ? firstDom.id : DEFAULT_DOMAIN_ID
    },
    local: {
      lastBackupAt: 0,
      intentText: '',
      posture: firstDom ? firstDom.defaultPosture : 'seated',
      lastRestIdx: 0
    },
    device: deviceFallback ? sanitizeDevicePrefs(deviceFallback) : createDefaultDevicePrefs(),
    goals,
    days: {},
    calendar: {}
  };
}

function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'goal' | 'track'): GoalId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'dom'): DomainId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'blk'): BlockId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'evt'): EventId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'phs'): PhaseId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'cyc'): CycleId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'sea'): SeasonId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'cue' | 'rule'): RuleId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: 'rest'): RestActivityId;
function cleanSafeId(rawId: unknown, fallbackId: string, prefix: string): string {
  const candidate = String(rawId || fallbackId || '').trim().slice(0, ENTITY_ID_MAX_LEN);
  return isValidEntityId(candidate) ? candidate : makeId(prefix);
}

function sanitizeDomain(raw: unknown, fallbackId: string, seenDomIds: Set<string> | null = null): DomainRecord | null {
  if (!isRecord(raw)) return null;
  const name = String(raw['name'] || '').trim().slice(0, 40);
  if (!name) return null;
  let id = cleanSafeId(raw['id'], fallbackId, 'dom');
  if (seenDomIds) {
    while (seenDomIds.has(id)) id = makeId('dom');
    seenDomIds.add(id);
  }
  return {
    id,
    name,
    defaultPosture: raw['defaultPosture'] === 'standing' ? 'standing' : 'seated',
    archived: Boolean(raw['archived'])
  };
}

export function sanitizeGoal(
  raw: unknown,
  fallbackOrder = 0,
  seenGoalIds: Set<string> | null = null,
  seenDomIds: Set<string> | null = null
): GoalRecord | null {
  if (!isRecord(raw)) return null;
  const name = String(raw['name'] || '').trim().slice(0, 48);
  if (!name) return null;
  const kind: GoalKind = raw['kind'] === 'track' ? 'track' : 'goal';
  let id = cleanSafeId(raw['id'], '', kind);
  if (seenGoalIds) {
    while (seenGoalIds.has(id)) id = makeId(kind);
    seenGoalIds.add(id);
  }

  const domains: DomainRecord[] = [];
  if (Array.isArray(raw['domains'])) {
    for (const dRaw of raw['domains'].slice(0, MAX_DOMAINS_PER_GOAL)) {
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

  const status: GoalStatus = isOneOf(GOAL_STATUSES, raw['status']) ? raw['status'] : 'planned';
  const createdAt = clampInt(raw['createdAt'], 0, Number.MAX_SAFE_INTEGER, 0);
  const updatedAt = clampInt(raw['updatedAt'], 0, Number.MAX_SAFE_INTEGER, createdAt);
  const startDate: IsoDateKey | null = isValidIsoDate(raw['startDate']) ? raw['startDate'] : null;
  const targetDate: IsoDateKey | null = isValidIsoDate(raw['targetDate']) ? raw['targetDate'] : null;
  const isTerminal = status === 'completed' || status === 'retired';

  const base = {
    id,
    name,
    accentToken: sanitizeAccentToken(raw['accentToken'], kind),
    status,
    sortOrder: clampInt(raw['sortOrder'], 0, 100000, fallbackOrder),
    createdAt,
    startDate,
    targetDate,
    tentative: String(raw['tentative'] || '').trim().slice(0, 40),
    pauseState: status === 'paused' ? sanitizePauseState(raw['pauseState']) : null,
    closedAt: isTerminal ? clampInt(raw['closedAt'], 0, Number.MAX_SAFE_INTEGER, null) : null,
    updatedAt,
    domains
  };
  if (kind === 'track') {
    const track: TrackItem = {
      ...base,
      kind: 'track',
      phases: [],
      cycles: sanitizeTrackCycles(raw['cycles']),
      pattaSnapshot: null
    };
    return track;
  }
  const goal: GoalItem = {
    ...base,
    kind: 'goal',
    phases: sanitizeGoalPhases(raw['phases']),
    cycles: [],
    pattaSnapshot: status === 'completed' ? sanitizePattaSnapshot(raw['pattaSnapshot']) : null
  };
  return goal;
}

function sortGoalsDeterministically(list: GoalRecord[]): GoalRecord[] {
  return list.sort((a, b) => (a.sortOrder - b.sortOrder) || (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
}

export function normalizeGoalActiveInvariants(
  goals: GoalRecord[],
  preferredContextId: GoalId | null = null
): { goals: GoalRecord[]; activeGoalContextId: GoalId | null } {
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

  const activeTracks: GoalRecord[] = [];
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
    if (fallback) {
      fallback.status = 'active';
      fallback.pauseState = null;
      fallback.closedAt = null;
      if (fallback.kind === 'goal') primaryGoal = fallback;
      else activeTracks.push(fallback);
    }
  }

  const activeIds = new Set<GoalId>([
    ...(primaryGoal ? [primaryGoal.id] : []),
    ...activeTracks.map((t) => t.id)
  ]);
  const fallbackActiveId: GoalId | null = primaryGoal ? primaryGoal.id : (activeTracks[0]?.id ?? goals[0]?.id ?? null);
  const activeGoalContextId: GoalId | null = (preferredContextId && activeIds.has(preferredContextId)) ? preferredContextId : fallbackActiveId;

  return { goals, activeGoalContextId };
}

export function sanitizeGoals(
  rawGoals: unknown,
  preferredContextId: GoalId | null = null
): { goals: GoalRecord[]; activeGoalContextId: GoalId | null } {
  const seenGoalIds = new Set<string>();
  const seenDomIds = new Set<string>();
  const out: GoalRecord[] = [];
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

export function cloneFrictionRules(rules: readonly DeepReadonly<FrictionRule>[]): FrictionRule[] {
  return rules.map((r) => ({ id: r.id, text: r.text }));
}

export function sanitizeFrictionRules(raw: unknown): FrictionRule[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: FrictionRule[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const text = String(item['text'] || '').trim().slice(0, 96);
    if (!text) continue;
    let id = cleanSafeId(item['id'], '', 'cue');
    while (seen.has(id)) id = makeId('cue');
    seen.add(id);
    out.push({ id, text });
    if (out.length >= MAX_FRICTION_RULES) break;
  }
  return out.length > 0 ? out : null;
}

export function getFrictionRules(s: ReadonlyWorkspaceState | null | undefined): readonly DeepReadonly<FrictionRule>[] {
  if (Array.isArray(s?.config?.frictionRules) && s.config.frictionRules.length > 0) return s.config.frictionRules;
  return s?.config?.voice === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES;
}

export function getHighFrictionMin(s: ReadonlyWorkspaceState | null | undefined): number {
  const len = getFrictionRules(s).length;
  return Math.max(1, Math.ceil(len * 0.7));
}

export function cloneRestActivities(list: readonly DeepReadonly<RestActivity>[]): RestActivity[] {
  return list.map((a) => ({ id: a.id, title: a.title, desc: a.desc || '' }));
}

export function sanitizeRestActivities(raw: unknown): RestActivity[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: RestActivity[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const title = String(item['title'] || '').trim().slice(0, 64);
    if (!title) continue;
    const desc = String(item['desc'] || '').trim().slice(0, 160);
    let id = cleanSafeId(item['id'], '', 'rest');
    while (seen.has(id)) id = makeId('rest');
    seen.add(id);
    out.push({ id, title, desc });
    if (out.length >= MAX_REST_ACTIVITIES) break;
  }
  return out.length > 0 ? out : null;
}

export function getRestActivities(s: ReadonlyWorkspaceState | null | undefined): readonly DeepReadonly<RestActivity>[] {
  if (Array.isArray(s?.config?.restActivities) && s.config.restActivities.length > 0) return s.config.restActivities;
  const isDir = s?.config?.voice === 'direct';
  return REST_ACTIVITIES.map((a) => ({
    id: a.id,
    title: (isDir && a.directTitle) ? a.directTitle : a.title,
    desc: (isDir && a.directDesc) ? a.directDesc : a.desc
  }));
}

export function sanitizeTimerEndBehavior(raw: unknown): TimerEndBehavior {
  return raw === 'auto' ? 'auto' : 'overtime';
}

export function sanitizeRailState(raw: unknown): RailState {
  return (raw === 'open' || raw === 'collapsed') ? raw : 'auto';
}

export function sanitizeRailModules(raw: unknown): RailModules {
  const src = isRecord(raw) ? raw : {};
  return {
    posture: typeof src['posture'] === 'boolean' ? src['posture'] : true,
    cues: typeof src['cues'] === 'boolean' ? src['cues'] : true,
    sleep: typeof src['sleep'] === 'boolean' ? src['sleep'] : true
  };
}

export function getRailModules(s: ReadonlyWorkspaceState | null | undefined): RailModules {
  const m = s?.device?.railModules;
  if (m && typeof m.posture === 'boolean' && typeof m.cues === 'boolean' && typeof m.sleep === 'boolean') return m;
  return sanitizeRailModules(m);
}

export function sanitizeDesignCraft(raw: unknown): DesignCraft {
  const src = isRecord(raw) ? raw : {};
  const out: DesignCraft = { atmosphere: true, veil: true };
  for (const k of DESIGN_CRAFT_KEYS) out[k] = typeof src[k] === 'boolean' ? src[k] : true;
  return out;
}

export function getDesignCraft(s: ReadonlyWorkspaceState | null | undefined): DesignCraft {
  const c = s?.device?.designCraft;
  if (c && DESIGN_CRAFT_KEYS.every((k) => typeof c[k] === 'boolean')) return c;
  return sanitizeDesignCraft(c);
}

export function hasAnyRailModule(s: ReadonlyWorkspaceState | null | undefined): boolean {
  const m = getRailModules(s);
  return m.posture || m.cues || m.sleep;
}

export function isRailExpanded(s: ReadonlyWorkspaceState | null | undefined): boolean {
  if (!hasAnyRailModule(s)) return false;
  if (s?.device?.railState === 'open') return true;
  if (s?.device?.railState === 'collapsed') return false;
  return s?.config?.voice === 'direct';
}

export function sanitizeBlockRef(raw: unknown): BlockRef | null {
  if (!isRecord(raw)) return null;
  const kind = String(raw['kind'] || '').trim().slice(0, 32);
  const id = String(raw['id'] || '').trim().slice(0, 64);
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(kind) || !/^[a-zA-Z0-9_:-]{1,64}$/.test(id)) return null;
  return { kind, id };
}

function sanitizeBlock(raw: unknown, seenIds: Set<string> | null = null): Block | null {
  if (!isRecord(raw)) return null;
  let id = cleanSafeId(raw['id'], '', 'blk');
  if (seenIds) {
    while (seenIds.has(id)) id = makeId('blk');
    seenIds.add(id);
  }
  const kind = raw['kind'] === 'rest' ? 'rest' : 'focus';
  const blkState: BlockState = kind === 'rest' ? 'inscribed' : (isOneOf(BLOCK_STATES, raw['state']) ? raw['state'] : 'inscribed');
  const plannedMin = clampInt(raw['plannedMin'], 1, 240, kind === 'rest' ? 5 : 25);
  const intent = String(raw['intent'] || '').trim().slice(0, 100);
  const computeInscribedTiming = (): {
    startAt: number | null;
    endAt: number | null;
    actualMin: number;
    source: BlockSource;
  } => {
    const endAt = clampInt(raw['endAt'], 0, Number.MAX_SAFE_INTEGER, 0) || null;
    const actualMin = clampInt(raw['actualMin'], 1, 240, plannedMin);
    let startAt = clampInt(raw['startAt'], 0, Number.MAX_SAFE_INTEGER, 0) || null;
    if (endAt !== null) {
      if (startAt === null) startAt = Math.max(0, endAt - actualMin * 60000);
      else if (startAt > endAt) startAt = endAt;
    }
    const source: BlockSource = isOneOf(BLOCK_SOURCES, raw['source']) ? raw['source'] : 'timer';
    return { startAt, endAt, actualMin, source };
  };
  if (kind === 'rest') {
    const timing = computeInscribedTiming();
    return {
      id,
      kind: 'rest',
      state: 'inscribed',
      intent,
      plannedMin,
      startAt: timing.startAt,
      endAt: timing.endAt,
      actualMin: timing.actualMin,
      source: timing.source
    };
  }
  const bucket: BlockBucket | null = isOneOf(BLOCK_BUCKETS, raw['bucket']) ? raw['bucket'] : (blkState === 'bead' ? 'anytime' : null);
  const plannedStartMin = (raw['plannedStartMin'] !== null && raw['plannedStartMin'] !== undefined && raw['plannedStartMin'] !== '')
    ? clampInt(raw['plannedStartMin'], 0, 1439, null)
    : null;
  const goalId: GoalId | null = parseEntityId<GoalId>(raw['goalId']);
  const domainId: DomainId | null = parseEntityId<DomainId>(raw['domainId']);
  const posture: Posture = raw['posture'] === 'standing' ? 'standing' : 'seated';
  const ref = sanitizeBlockRef(raw['ref']);

  if (blkState === 'bead' || (blkState === 'anchored' && plannedStartMin === null)) {
    return {
      id,
      kind: 'focus',
      state: 'bead',
      goalId,
      domainId,
      intent,
      posture,
      bucket: bucket || 'anytime',
      plannedStartMin: null,
      plannedMin,
      startAt: null,
      endAt: null,
      actualMin: null,
      source: null,
      rating: null,
      ref
    };
  }
  if (blkState === 'anchored' && plannedStartMin !== null) {
    return {
      id,
      kind: 'focus',
      state: 'anchored',
      goalId,
      domainId,
      intent,
      posture,
      bucket: null,
      plannedStartMin,
      plannedMin,
      startAt: null,
      endAt: null,
      actualMin: null,
      source: null,
      rating: null,
      ref
    };
  }
  const timing = computeInscribedTiming();
  return {
    id,
    kind: 'focus',
    state: 'inscribed',
    goalId,
    domainId,
    intent,
    posture,
    bucket,
    plannedStartMin,
    plannedMin,
    startAt: timing.startAt,
    endAt: timing.endAt,
    actualMin: timing.actualMin,
    source: timing.source,
    rating: isValidRating(raw['rating']) ? raw['rating'] : null,
    ref
  };
}

export function sanitizeDay(raw: unknown): DayRecord {
  if (!isRecord(raw)) return createEmptyDay();
  const friction: FrictionMap = {};
  if (isRecord(raw['friction'])) {
    let fCount = 0;
    for (const [k, v] of Object.entries(raw['friction'])) {
      const ruleId = v === true ? parseEntityId<RuleId>(k) : null;
      if (ruleId) {
        friction[ruleId] = true;
        fCount += 1;
        if (fCount >= 24) break;
      }
    }
  }
  const seenBlkIds = new Set<string>();
  const blocks: Block[] = [];
  if (Array.isArray(raw['blocks'])) {
    for (const item of raw['blocks'].slice(0, MAX_BLOCKS_PER_DAY)) {
      const clean = sanitizeBlock(item, seenBlkIds);
      if (clean) blocks.push(clean);
    }
  }
  const floorLocked = sanitizeFloorLocked(raw['floorLocked']);
  return {
    dayMode: isOneOf(DAY_MODES, raw['dayMode']) ? raw['dayMode'] : null,
    floorLocked,
    floorPinned: Boolean(raw['floorPinned'] && floorLocked !== null),
    napFree: typeof raw['napFree'] === 'boolean' ? raw['napFree'] : true,
    headline: typeof raw['headline'] === 'string' ? raw['headline'].trim().slice(0, 300) : '',
    friction,
    blocks,
    updatedAt: clampInt(raw['updatedAt'], 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

export function sanitizeRecurrence(raw: unknown): RecurrenceRule | null {
  if (!isRecord(raw)) return null;
  const freq = (raw['freq'] === 'daily' || raw['freq'] === 'weekly' || raw['freq'] === 'monthly' || raw['freq'] === 'yearly') ? raw['freq'] : null;
  if (!freq) return null;
  const byWeekday = Array.isArray(raw['byWeekday'])
    ? Array.from(new Set(raw['byWeekday'].map((n: unknown) => clampInt(n, 0, 6, -1)).filter((n) => n >= 0 && n <= 6))).sort((a, b) => a - b)
    : [];
  const exDates: IsoDateKey[] = Array.isArray(raw['exDates'])
    ? Array.from(new Set(raw['exDates'].filter((d): d is IsoDateKey => isValidIsoDate(d)))).slice(0, 200)
    : [];
  return {
    freq,
    interval: clampInt(raw['interval'], 1, 12, 1),
    byWeekday,
    until: isValidIsoDate(raw['until']) ? raw['until'] : null,
    exDates
  };
}

export function sanitizeCalendarEvent(raw: unknown, seenIds: Set<string> | null = null): CalendarEvent | null {
  if (!isRecord(raw)) return null;
  const title = String(raw['title'] || '').trim().slice(0, 80);
  if (!title || !isValidIsoDate(raw['startDate'])) return null;
  let id = cleanSafeId(raw['id'], '', 'evt');
  if (seenIds) {
    while (seenIds.has(id)) id = makeId('evt');
    seenIds.add(id);
  }
  const startDate: IsoDateKey = raw['startDate'];
  const timeMode: CalendarTimeMode = isOneOf(CALENDAR_TIME_MODES, raw['timeMode']) ? raw['timeMode'] : 'interval';
  const rawEndDate: IsoDateKey = isValidIsoDate(raw['endDate']) ? raw['endDate'] : startDate;
  const endDate: IsoDateKey = timeMode === 'point'
    ? startDate
    : (rawEndDate < startDate ? startDate : rawEndDate);
  const goalId: GoalId | null = parseEntityId<GoalId>(raw['goalId']);
  const evtKind: CalendarEventKind = isOneOf(CALENDAR_EVENT_KINDS, raw['kind']) ? raw['kind'] : 'anchor';
  const evtSource: 'local' | 'ics' = raw['source'] === 'ics' ? 'ics' : 'local';
  const base = {
    id,
    title,
    kind: evtKind,
    startDate,
    endDate,
    recurrence: sanitizeRecurrence(raw['recurrence']),
    goalId,
    source: evtSource,
    externalUid: (typeof raw['externalUid'] === 'string' && raw['externalUid'].trim()) ? raw['externalUid'].trim().slice(0, 128) : null,
    sourceTag: (typeof raw['sourceTag'] === 'string' && raw['sourceTag'].trim()) ? raw['sourceTag'].trim().slice(0, 64) : null,
    updatedAt: clampInt(raw['updatedAt'], 0, Number.MAX_SAFE_INTEGER, 0)
  };
  if (timeMode === 'point') {
    return { ...base, timeMode: 'point', startMin: clampInt(raw['startMin'], 0, 1439, 540), endMin: null };
  }
  if (timeMode === 'interval') {
    const startMin = clampInt(raw['startMin'], 0, 1439, 540);
    const minEnd = startDate === endDate ? Math.min(1440, startMin + 1) : 1;
    const endMin = clampInt(raw['endMin'], minEnd, 1440, Math.min(1440, startMin + 60));
    return { ...base, timeMode: 'interval', startMin, endMin };
  }
  return { ...base, timeMode: 'allDay', startMin: null, endMin: null };
}

function rankCalendarEvent(evt: ReadonlyCalendarEvent, todayKey: IsoDateKey = localDateKey()): number {
  const localBoost = evt.source !== 'ics' ? 4 : 0;
  const activeBoost = (evt.recurrence || evt.endDate >= todayKey) ? 2 : 0;
  const goalBoost = evt.goalId ? 1 : 0;
  return localBoost + activeBoost + goalBoost;
}

export function compareCalendarEventPriority(
  a: ReadonlyCalendarEvent,
  b: ReadonlyCalendarEvent,
  todayKey: IsoDateKey = localDateKey()
): number {
  return (rankCalendarEvent(b, todayKey) - rankCalendarEvent(a, todayKey))
    || b.endDate.localeCompare(a.endDate)
    || (b.updatedAt - a.updatedAt)
    || a.id.localeCompare(b.id);
}

function sanitizeCalendar(rawCalendar: unknown, cutoffMin: number | null | undefined = 0): CalendarMap {
  const out: CalendarMap = {};
  const items: unknown[] = Array.isArray(rawCalendar)
    ? rawCalendar
    : (isRecord(rawCalendar) ? Object.values(rawCalendar) : []);
  if (items.length === 0) return out;
  const seen = new Set<string>();
  const cleaned: CalendarEvent[] = [];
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

export function isValidNoteKey(key: unknown): key is NoteKey {
  if (typeof key !== 'string') return false;
  return key === SCRATCH_KEY
    || (key.startsWith('domain:') && isValidEntityId(key.slice(7)))
    || (key.startsWith('goal:') && isValidEntityId(key.slice(5)))
    || (key.startsWith('diary:') && isValidIsoDate(key.slice(6)));
}

export function parseNoteKey(raw: unknown): NoteKey | null {
  return isValidNoteKey(raw) ? raw : null;
}

export function sanitizeNote(key: unknown, raw: unknown): NoteRecord | null {
  if (!isValidNoteKey(key) || !isRecord(raw)) return null;
  const body = typeof raw['body'] === 'string' ? raw['body'].slice(0, NOTE_MAX_CHARS) : '';
  if (!body.trim()) return null;
  return {
    key,
    body,
    updatedAt: clampInt(raw['updatedAt'], 0, Number.MAX_SAFE_INTEGER, Date.now())
  };
}

export function sanitizeNotes(rawNotes: unknown): NotesMap {
  const out: NotesMap = {};
  const entries: Array<[unknown, unknown]> = Array.isArray(rawNotes)
    ? rawNotes.map((r: unknown) => [isRecord(r) ? r['key'] : null, r])
    : (isRecord(rawNotes) ? Object.entries(rawNotes) : []);
  if (entries.length === 0) return out;
  const deduped = new Map<NoteKey, NoteRecord>();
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

function createDefaultDevicePrefs(): DevicePrefs {
  return {
    theme: 'light',
    grayscale: false,
    textScale: 100,
    chime: true,
    railState: 'auto',
    railModules: { posture: true, cues: true, sleep: true },
    designCraft: { atmosphere: true, veil: true }
  };
}

export function sanitizeDevicePrefs(raw: unknown, fallback: DevicePrefs | null = null): DevicePrefs {
  const base: DevicePrefs = fallback || createDefaultDevicePrefs();
  const src = isRecord(raw) ? raw : {};
  return {
    theme: src['theme'] === 'dark' ? 'dark' : (src['theme'] === 'light' ? 'light' : base.theme),
    grayscale: typeof src['grayscale'] === 'boolean' ? src['grayscale'] : Boolean(base.grayscale),
    textScale: src['textScale'] !== undefined ? sanitizeTextScale(src['textScale']) : sanitizeTextScale(base.textScale),
    chime: typeof src['chime'] === 'boolean' ? src['chime'] : Boolean(base.chime),
    railState: src['railState'] !== undefined ? sanitizeRailState(src['railState']) : sanitizeRailState(base.railState),
    railModules: src['railModules'] !== undefined ? sanitizeRailModules(src['railModules']) : sanitizeRailModules(base.railModules),
    designCraft: src['designCraft'] !== undefined ? sanitizeDesignCraft(src['designCraft']) : sanitizeDesignCraft(base.designCraft)
  };
}

export function sanitizeConfigMeta(raw: unknown): MetaConfig {
  const src = isRecord(raw) ? raw : {};
  const floorUnit = sanitizeFloorUnit(src['floorUnit']);
  const dayCutoffMin = sanitizeDayCutoff(src['dayCutoffMin']);
  return {
    dayWindow: sanitizeDayWindow(src['dayWindow'], dayCutoffMin),
    dayCutoffMin,
    focusMin: clampInt(src['focusMin'], 1, 180, 25),
    restMin: clampInt(src['restMin'], 1, 60, 5),
    autoRest: typeof src['autoRest'] === 'boolean' ? src['autoRest'] : true,
    timerEndBehavior: sanitizeTimerEndBehavior(src['timerEndBehavior']),
    floorUnit,
    defaultRhythm: sanitizeRhythmProfile(src['defaultRhythm'], floorUnit, false),
    seasons: sanitizeRhythmSeasons(src['seasons'], floorUnit),
    restActivities: sanitizeRestActivities(src['restActivities']),
    restRatingPrompt: typeof src['restRatingPrompt'] === 'boolean' ? src['restRatingPrompt'] : true,
    voice: src['voice'] === 'direct' ? 'direct' : 'calm',
    frictionRules: sanitizeFrictionRules(src['frictionRules'])
  };
}

export function sanitizeWorkspaceMeta(raw: unknown, goals: readonly ReadonlyGoalRecord[]): MetaWorkspace {
  const src = isRecord(raw) ? raw : {};
  const contextGoal = goals.find((g) => g.id === src['activeGoalContextId'] && g.status === 'active')
    || goals.find((g) => g.kind === 'goal' && g.status === 'active')
    || goals.find((g) => g.status === 'active')
    || goals[0];
  const activeDomains = contextGoal ? contextGoal.domains.filter((d) => !d.archived) : [];
  const chosenDomain = activeDomains.find((d) => d.id === src['activeDomainId']) || activeDomains[0];
  return {
    activeGoalContextId: contextGoal ? contextGoal.id : null,
    activeDomainId: chosenDomain ? chosenDomain.id : null
  };
}

export function sanitizeLocalMeta(
  raw: unknown,
  restActivities: readonly DeepReadonly<RestActivity>[] | null = null,
  defaultPosture: Posture = 'seated'
): MetaLocal {
  const src = isRecord(raw) ? raw : {};
  const restLen = Array.isArray(restActivities) && restActivities.length > 0 ? restActivities.length : REST_ACTIVITIES.length;
  const fallbackPosture: Posture = defaultPosture === 'standing' ? 'standing' : 'seated';
  return {
    lastBackupAt: clampInt(src['lastBackupAt'], 0, Number.MAX_SAFE_INTEGER, 0),
    intentText: typeof src['intentText'] === 'string' ? src['intentText'].slice(0, 100) : '',
    posture: src['posture'] === 'standing' ? 'standing' : (src['posture'] === 'seated' ? 'seated' : fallbackPosture),
    lastRestIdx: clampInt(src['lastRestIdx'], 0, restLen - 1, 0)
  };
}

function sanitizeClockMeta(raw: unknown): MetaClock {
  const src = isRecord(raw) ? raw : {};
  return {
    version: SCHEMA_VERSION,
    seq: clampInt(src['seq'], 0, Number.MAX_SAFE_INTEGER, 0),
    updatedAt: clampInt(src['updatedAt'], 0, Number.MAX_SAFE_INTEGER, 0),
    notesUpdatedAt: clampInt(src['notesUpdatedAt'], 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

export function sanitizeState(raw: unknown): WorkspaceState {
  const def = createDefaultState();
  if (!isRecord(raw)) return def;

  const rawWs = isRecord(raw['workspace']) ? raw['workspace'] : {};
  const preferredCtxId: GoalId | null = parseEntityId<GoalId>(rawWs['activeGoalContextId']);
  const { goals, activeGoalContextId } = sanitizeGoals(raw['goals'], preferredCtxId);
  const clock = sanitizeClockMeta(raw['clock']);
  const config = sanitizeConfigMeta(raw['config']);
  const workspace = sanitizeWorkspaceMeta({ ...rawWs, activeGoalContextId }, goals);
  const ctxGoal = goals.find((g) => g.id === workspace.activeGoalContextId) || goals[0];
  const ctxDom = ctxGoal ? (ctxGoal.domains.find((d) => d.id === workspace.activeDomainId) || ctxGoal.domains[0]) : undefined;
  const local = sanitizeLocalMeta(raw['local'], config.restActivities, ctxDom?.defaultPosture || 'seated');
  const device = sanitizeDevicePrefs(raw['device'], def.device);
  const days: DaysMap = {};
  if (isRecord(raw['days'])) {
    for (const [k, v] of Object.entries(raw['days'])) {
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
    calendar: sanitizeCalendar(raw['calendar'], config.dayCutoffMin)
  };
}

export const isGoalTerminal = (g: Pick<ReadonlyGoalRecord, 'status'> | null | undefined): boolean =>
  Boolean(g && (g.status === 'completed' || g.status === 'retired'));

export function getBlockDayInterval(
  blk: ReadonlyBlock | null | undefined,
  dateKey: IsoDateKey,
  cutoffMin: number | null | undefined = 0
): { startMin: number; endMin: number } | null {
  if (!blk || (blk.kind !== 'focus' && blk.kind !== 'rest') || !isValidIsoDate(dateKey)) return null;
  const cut = sanitizeDayCutoff(cutoffMin);
  const maxEnd = 1440 + cut;
  if (blk.state === 'inscribed') {
    const dur = Math.max(1, Number(blk.actualMin) || 1);
    const endTs = (typeof blk.endAt === 'number' && Number.isFinite(blk.endAt) && blk.endAt > 0) ? blk.endAt : null;
    const startTs = (typeof blk.startAt === 'number' && Number.isFinite(blk.startAt) && blk.startAt > 0)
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
  if (blk.state === 'anchored') {
    if (typeof blk.plannedStartMin !== 'number' || !Number.isInteger(blk.plannedStartMin)) return null;
    const startMin = Math.max(0, Math.min(maxEnd - 1, toLogicalDayMin(blk.plannedStartMin, cut)));
    const dur = Math.max(1, Number(blk.plannedMin) || 25);
    const endMin = Math.min(maxEnd, startMin + dur);
    return { startMin, endMin };
  }
  return null;
}
