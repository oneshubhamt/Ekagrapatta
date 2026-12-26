/* =========================================================================
 * CANONICAL SEMANTIC ID & KEYSPACE ALIASES (SCHEMA_VERSION = 5)
 * ========================================================================= */

/** Local civil date in strict YYYY-MM-DD format. */
export type IsoDateKey = string;

export type GoalId = string;
export type DomainId = string;
export type BlockId = string;
export type EventId = string;
export type PhaseId = string;
export type CycleId = string;
export type SeasonId = string;
export type RuleId = string;
export type RestActivityId = string;

export type ScratchNoteKey = 'scratch';
export type DomainNoteKey = `domain:${DomainId}`;
export type GoalNoteKey = `goal:${GoalId}`;
export type DiaryNoteKey = `diary:${IsoDateKey}`;
export type NoteKey = ScratchNoteKey | DomainNoteKey | GoalNoteKey | DiaryNoteKey;

export type StoreRevName = 'days' | 'goals' | 'calendar' | 'config' | 'workspace' | 'device';
export type WorkspaceViewId = 'plan' | 'focus' | 'insights';
export type InvalidateScope = WorkspaceViewId | 'all';

export type ModalId =
  | 'notes-drawer'
  | 'goal-manager-modal'
  | 'manual-log-modal'
  | 'data-modal'
  | 'recovery-modal'
  | 'settings-modal';
