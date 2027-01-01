/* =========================================================================
 * CANONICAL NOMINAL / BRANDED SEMANTIC ID & KEYSPACE TYPES (SCHEMA_VERSION = 6)
 * ========================================================================= */

declare const __brand: unique symbol;

/** Zero-runtime-cost nominal phantom brand wrapper (unique symbol prevents string-key reflection collisions). */
type Brand<T, B extends string> = T & { readonly [__brand]: B };

/** Local civil date in strict YYYY-MM-DD format. */
export type IsoDateKey = Brand<string, 'IsoDateKey'>;

export type GoalId = Brand<string, 'GoalId'>;
export type DomainId = Brand<string, 'DomainId'>;
export type BlockId = Brand<string, 'BlockId'>;
export type EventId = Brand<string, 'EventId'>;
export type PhaseId = Brand<string, 'PhaseId'>;
export type CycleId = Brand<string, 'CycleId'>;
export type SeasonId = Brand<string, 'SeasonId'>;
export type RuleId = Brand<string, 'RuleId'>;
export type RestActivityId = Brand<string, 'RestActivityId'>;

export type BrandedId =
  | IsoDateKey
  | GoalId
  | DomainId
  | BlockId
  | EventId
  | PhaseId
  | CycleId
  | SeasonId
  | RuleId
  | RestActivityId;

type ScratchNoteKey = 'scratch';
export type DomainNoteKey = `domain:${DomainId}`;
export type GoalNoteKey = `goal:${GoalId}`;
export type DiaryNoteKey = `diary:${IsoDateKey}`;
export type NoteKey = ScratchNoteKey | DomainNoteKey | GoalNoteKey | DiaryNoteKey;

export type StoreRevName = 'days' | 'goals' | 'calendar' | 'config' | 'workspace' | 'device' | 'local';
export type WorkspaceViewId = 'plan' | 'focus' | 'insights';
export type InvalidateScope = WorkspaceViewId | 'all' | 'shell' | 'modals' | 'notes';
export type InsightsRangeKey = '7d' | '30d' | '90d' | 'all';
export type GoalAllocKey = GoalId | '__unassigned__';
export type DomainAllocKey = DomainId | `${GoalAllocKey}::${string}`;

export type ModalId =
  | 'notes-drawer'
  | 'goal-manager-modal'
  | 'manual-log-modal'
  | 'data-modal'
  | 'recovery-modal'
  | 'settings-modal';
