/* =========================================================================
 * 3C-1. STORAGE SLICE SNAPSHOT & ATOMIC ROLLBACK HELPERS (DOM-FREE)
 * ========================================================================= */
import {
  cloneCalendarEvent,
  cloneFrictionRules,
  cloneGoal,
  cloneGoals,
  cloneRestActivities,
  cloneRhythmProfile,
  cloneRhythmSeasons
} from '../core/schema';
import { typedKeys } from '../core/utils';

import type {
  Block,
  CalendarEvent,
  CalendarMap,
  DayRecord,
  EventId,
  GoalRecord,
  IsoDateKey,
  MetaConfig,
  MetaLocal,
  MetaWorkspace,
  SyncMutationSpec,
  WorkspaceState
} from '../types/index';

export function cloneBlockSnapshot(b: Block): Block {
  if (b.kind === 'rest') return { ...b };
  return { ...b, ref: b.ref ? { ...b.ref } : null };
}

export function cloneDaySnapshot(d: DayRecord): DayRecord {
  return {
    dayMode: d.dayMode,
    floorLocked: d.floorLocked ? { ...d.floorLocked } : null,
    floorPinned: d.floorPinned,
    napFree: d.napFree,
    headline: d.headline,
    friction: { ...d.friction },
    blocks: d.blocks.map(cloneBlockSnapshot),
    updatedAt: d.updatedAt
  };
}

export function cloneConfigSnapshot(c: MetaConfig): MetaConfig {
  return {
    dayWindow: { ...c.dayWindow },
    dayCutoffMin: c.dayCutoffMin,
    focusMin: c.focusMin,
    restMin: c.restMin,
    autoRest: c.autoRest,
    timerEndBehavior: c.timerEndBehavior,
    floorUnit: c.floorUnit,
    defaultRhythm: cloneRhythmProfile(c.defaultRhythm, true),
    seasons: cloneRhythmSeasons(c.seasons),
    restActivities: c.restActivities ? cloneRestActivities(c.restActivities) : null,
    restRatingPrompt: c.restRatingPrompt,
    voice: c.voice,
    frictionRules: c.frictionRules ? cloneFrictionRules(c.frictionRules) : null
  };
}

export function createSliceRollback(draft: WorkspaceState, spec: SyncMutationSpec, dayKey: IsoDateKey | null): () => void {
  const prevConfig: MetaConfig | null = spec.config ? cloneConfigSnapshot(draft.config) : null;
  const prevWorkspace: MetaWorkspace | null = spec.workspace ? { ...draft.workspace } : null;
  const prevLocal: MetaLocal | null = spec.local ? { ...draft.local } : null;
  const hasPrevDay = Boolean(dayKey && Object.prototype.hasOwnProperty.call(draft.days, dayKey));
  const curDay = dayKey ? draft.days[dayKey] : undefined;
  const prevDay: DayRecord | undefined = curDay ? cloneDaySnapshot(curDay) : undefined;
  const singleGoalId = (!spec.snapGoals && spec.goalId && spec.goalIds === undefined && !spec.deletedGoalId) ? spec.goalId : null;
  const singleGoalIdx = singleGoalId ? draft.goals.findIndex((g) => g.id === singleGoalId) : -1;
  const singleGoalCur = singleGoalIdx >= 0 ? draft.goals[singleGoalIdx] : undefined;
  const prevSingleGoal: { idx: number; rec: GoalRecord } | null = singleGoalCur ? { idx: singleGoalIdx, rec: cloneGoal(singleGoalCur) } : null;
  const snapGoals = Boolean(!prevSingleGoal && (spec.snapGoals || spec.goalId || spec.goalIds !== undefined || spec.deletedGoalId));
  const prevGoals: GoalRecord[] | null = snapGoals ? cloneGoals(draft.goals) : null;
  const calKeys = new Set<EventId>();
  if (spec.calendarId) calKeys.add(spec.calendarId);
  if (spec.deletedCalendarId) calKeys.add(spec.deletedCalendarId);
  if (Array.isArray(spec.calendarIds)) for (const id of spec.calendarIds) calKeys.add(id);
  if (Array.isArray(spec.deletedCalendarIds)) for (const id of spec.deletedCalendarIds) calKeys.add(id);
  let prevCalEntries: Map<EventId, CalendarEvent | undefined> | null = null;
  let prevCalFull: CalendarMap | null = null;
  if (spec.snapCalendar || (calKeys.size === 0 && (spec.calendarIds !== undefined || spec.deletedCalendarIds !== undefined))) {
    const fullCopy: CalendarMap = {};
    for (const id of typedKeys(draft.calendar)) {
      const cur = draft.calendar[id];
      if (cur) fullCopy[id] = cloneCalendarEvent(cur);
    }
    prevCalFull = fullCopy;
  } else if (calKeys.size > 0) {
    prevCalEntries = new Map<EventId, CalendarEvent | undefined>();
    for (const id of calKeys) {
      const cur = draft.calendar[id];
      prevCalEntries.set(id, cur ? cloneCalendarEvent(cur) : undefined);
    }
  }

  return (): void => {
    if (prevConfig) draft.config = prevConfig;
    if (prevWorkspace) draft.workspace = prevWorkspace;
    if (prevLocal) draft.local = prevLocal;
    if (dayKey) {
      if (hasPrevDay && prevDay) draft.days[dayKey] = prevDay;
      else delete draft.days[dayKey];
    }
    if (prevSingleGoal) draft.goals[prevSingleGoal.idx] = prevSingleGoal.rec;
    else if (prevGoals) draft.goals = prevGoals;
    if (prevCalFull) {
      draft.calendar = prevCalFull;
    } else if (prevCalEntries) {
      for (const [id, evt] of prevCalEntries) {
        if (evt) draft.calendar[id] = evt;
        else delete draft.calendar[id];
      }
    }
  };
}
