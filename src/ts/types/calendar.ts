/* =========================================================================
 * PURE CALENDAR ENGINE & .ICS DTO CONTRACTS
 * ========================================================================= */
import type { IsoDateKey } from './ids';
import type { CalendarEvent, ReadonlyGoalRecord } from './schema';

export interface IsoParts {
  year: number;
  month: number;
  day: number;
}

export interface PackedLaneItem<T> {
  item: T;
  lane: number;
  laneCount: number;
}

export interface TimeSpanLike {
  startMin: number;
  endMin: number;
}

export interface OpenPocketOptions {
  cutoffMin?: number;
  focusMin?: number;
  restMin?: number;
  liveSeg?: TimeSpanLike | null;
  spillover?: TimeSpanLike | null;
  minStartMin?: number;
}

export interface OpenPocket {
  startMin: number;
  endMin: number;
  durationMin: number;
  fitsCount: number;
  focusMin: number;
  restMin: number;
  label: string;
}

export interface ParsedIcsResult {
  events: CalendarEvent[];
  skipped: number;
  calendarName: string;
}

export interface IcsExportOptions {
  includePlanned?: boolean;
  includeMilestones?: boolean;
  fromDate?: IsoDateKey;
}

export interface IcsFeedSummary {
  sourceTag: string;
  count: number;
}

export type DatedReadonlyGoalRecord = ReadonlyGoalRecord & { readonly targetDate: IsoDateKey };

export interface HorizonDeadlineOverlap {
  first: DatedReadonlyGoalRecord;
  second: DatedReadonlyGoalRecord;
  gapDays: number;
}
