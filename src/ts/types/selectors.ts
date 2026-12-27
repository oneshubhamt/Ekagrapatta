/* =========================================================================
 * PURE SELECTOR, DAYLINE & LIFECYCLE PROJECTION DTO CONTRACTS
 * ========================================================================= */
import type { CycleId, DomainId, GoalId, IsoDateKey } from './ids';
import type {
  AccentToken,
  CalendarOccurrence,
  DayCue,
  FloorUnit,
  GoalKind,
  GoalPhase,
  GoalStatus,
  InscribedFocusBlock,
  NoteRecord,
  PattaSnapshot,
  PattaSnapshotDomain
} from './schema';

export interface DayFloorProgress {
  done: number;
  floor: number;
  unit: FloorUnit;
  met: boolean;
  pct: number;
}

export interface DayProjectionPrecomputed {
  events?: CalendarOccurrence[];
  cues?: DayCue[];
}

export interface WorkspaceSnapshotOptions {
  includePrivateText?: boolean;
  notes?: Record<string, NoteRecord> | null;
}

export interface CrossMidnightSpillover {
  prevDateKey: IsoDateKey;
  block: InscribedFocusBlock;
  startMin: number;
  endMin: number;
}

export interface DaylineEventSpan {
  evt: CalendarOccurrence;
  startMin: number;
  endMin: number;
}

export interface DaylinePointMarker {
  evt: CalendarOccurrence;
  timeMin: number;
  accentToken: AccentToken;
  goalName: string;
}

export interface GoalStatusMetaEntry {
  key: GoalStatus;
  badgeClass: string;
  glyph: string;
  label: string;
}

export interface FinalizedBlockAgg {
  totalMinutes: number;
  totalBlocks: number;
  activeDays: number;
  peakHour: number | null;
  topDomains: PattaSnapshotDomain[];
}

export interface GoalCompletionStats extends FinalizedBlockAgg {
  referencedBlocks: number;
  referencedDomainIds: Set<DomainId>;
}

export interface TrackCycleStats extends FinalizedBlockAgg {
  weekDays: number;
  weekBlocks: number;
}

export interface CompletedArchivePlate {
  id: string;
  kind: 'goal' | 'cycle';
  goalId: GoalId;
  cycleId?: CycleId;
  title: string;
  subtitle: string;
  accentToken: AccentToken;
  closedAt: number;
  snapshot: PattaSnapshot;
}

export interface WarmPauseCue {
  goalId: GoalId;
  goalName: string;
  kind: GoalKind;
  accentToken: AccentToken;
  resumeDate: IsoDateKey;
  isOverdueDue: boolean;
  note: string;
  lastDomainId: DomainId | '';
  lastDomainName: string;
}

export interface CurrentGoalPhaseInfo {
  phase: GoalPhase;
  index: number;
  total: number;
}
