/* =========================================================================
 * 5B-1. GOAL & TRACK MANAGER RENDERER (LIFECYCLE, PHASES, CYCLES & ARCHIVE)
 * ========================================================================= */
import {
  MAX_CYCLES_PER_TRACK,
  MAX_DOMAINS_PER_GOAL,
  MAX_GOALS,
  MAX_PHASES_PER_GOAL
} from '../core/constants';
import {
  formatDateNice,
  formatDurationCompact,
  getLogicalDateKey
} from '../core/utils';
import {
  byButton,
  byId,
  byInput,
  byTextArea,
  el,
  getData,
  setActiveTab
} from '../core/dom';
import {
  getRailModules,
  isGoalTerminal,
  sanitizeAccentToken
} from '../core/schema';
import {
  activeDateKey,
  findGoalById,
  state
} from '../core/store';
import {
  computeCycleStats,
  computeGoalCompletionStats,
  findLastTouchedDomainForGoal,
  getActiveGoal,
  getCompletedArchivePlates,
  getCurrentGoalPhase,
  getGoalStatusMeta,
  orderedGoalsList
} from '../core/selectors';
import { storage } from '../storage/engine';
import { gm } from '../runtime/state';
import { ensureModalMounted } from './modals';
import type {
  CompletedArchivePlate,
  DeepReadonly,
  GoalCompletionStats,
  PattaSnapshot,
  ReadonlyGoalRecord
} from '../types/index';

export interface CompletionPlateOptions {
  snapOverride?: DeepReadonly<PattaSnapshot> | null;
  closedAt?: number | null;
  title?: string;
  subtitle?: string;
  actionBtn?: HTMLElement | null;
}

export function buildCompletionPlate(
  goal: ReadonlyGoalRecord | null,
  liveStats: GoalCompletionStats | null,
  opts: CompletionPlateOptions = {}
): HTMLDivElement {
  const snap = opts.snapOverride !== undefined
    ? opts.snapOverride
    : ((goal && goal.kind === 'goal' && goal.pattaSnapshot) ? goal.pattaSnapshot : null);
  const src = snap || liveStats || { totalMinutes: 0, totalBlocks: 0, activeDays: 0, peakHour: null, topDomains: [] };
  const totalMinutes = src.totalMinutes || 0;
  const totalBlocks = src.totalBlocks || 0;
  const activeDays = src.activeDays || 0;
  const peakHour = src.peakHour ?? null;
  const topDomains = Array.isArray(src.topDomains) ? src.topDomains : [];
  const reflection = snap?.reflection || '';
  const closedAt = opts.closedAt || goal?.closedAt || null;
  const closedStr = closedAt ? formatDateNice(getLogicalDateKey(new Date(closedAt), state.config.dayCutoffMin), false) : '';
  const titleText = opts.title || 'Completed Summary';
  const subtitleText = opts.subtitle || '';

  return el('div', { className: 'gm-plate-inner col' },
    el('div', { className: 'gm-plate-head' },
      el('div', { className: 'min-w-0 flex-1' },
        el('h3', { className: 'gm-plate-title' }, titleText),
        subtitleText && el('span', { className: 'muted txt-xs' }, subtitleText)
      ),
      el('div', { className: 'row gap-xs' },
        closedStr && el('span', { className: 'muted txt-xs mono' }, `Closed ${closedStr}`),
        opts.actionBtn || null
      )
    ),
    el('div', { className: 'gm-plate-stats' },
      el('div', { className: 'gm-plate-stat col gap-xs' },
        el('span', { className: 'gm-plate-val mono' }, formatDurationCompact(totalMinutes)),
        el('span', { className: 'gm-plate-lbl' }, 'Focused')
      ),
      el('div', { className: 'gm-plate-stat col gap-xs' },
        el('span', { className: 'gm-plate-val mono' }, String(totalBlocks)),
        el('span', { className: 'gm-plate-lbl' }, totalBlocks === 1 ? 'Block' : 'Blocks')
      ),
      el('div', { className: 'gm-plate-stat col gap-xs' },
        el('span', { className: 'gm-plate-val mono' }, String(activeDays)),
        el('span', { className: 'gm-plate-lbl' }, activeDays === 1 ? 'Active Day' : 'Active Days')
      ),
      el('div', { className: 'gm-plate-stat col gap-xs' },
        el('span', { className: 'gm-plate-val mono' }, peakHour !== null ? `${String(peakHour).padStart(2, '0')}:00` : '—'),
        el('span', { className: 'gm-plate-lbl' }, 'Peak Hour')
      )
    ),
    topDomains.length > 0 && el('div', { className: 'gm-plate-domains' },
      ...topDomains.map((d) => el('span', { className: 'tag-pill tag-domain mono' }, `${d.name} · ${formatDurationCompact(d.minutes)}`))
    ),
    reflection && el('p', { className: 'gm-plate-reflection' }, reflection)
  );
}

function renderGoalPhasesSection(goal: ReadonlyGoalRecord, readOnly: boolean): void {
  const sec = byId('gm-phases-section');
  const isGoal = goal.kind === 'goal';
  sec.hidden = !isGoal;
  if (!isGoal) return;

  const phases = Array.isArray(goal.phases) ? goal.phases : [];
  const curInfo = getCurrentGoalPhase(goal, activeDateKey);
  const atCap = phases.length >= MAX_PHASES_PER_GOAL;
  const locked = readOnly || isGoalTerminal(goal);
  byId('gm-phase-count').textContent = `${phases.length}/${MAX_PHASES_PER_GOAL}`;
  const addBtn = byButton('btn-gm-phase-add');
  addBtn.disabled = locked || atCap;
  addBtn.setAttribute('aria-expanded', String(gm.phaseFormOpen && !locked));
  addBtn.title = isGoalTerminal(goal)
    ? 'Restore Goal to edit phases'
    : (atCap ? `Limit of ${MAX_PHASES_PER_GOAL} phases per Goal reached` : 'Add a Goal phase');

  // Compact visual horizon strip
  const strip = byId('gm-phases-strip');
  strip.hidden = phases.length === 0 && !goal.targetDate;
  if (!strip.hidden) {
    const pills = phases.map((p, i) => {
      const isCur = curInfo && curInfo.phase.id === p.id;
      const dateSpan = p.startDate && p.endDate
        ? `${formatDateNice(p.startDate, false)} → ${formatDateNice(p.endDate, false)}`
        : (p.startDate ? `From ${formatDateNice(p.startDate, false)}` : (p.endDate ? `Until ${formatDateNice(p.endDate, false)}` : 'Undated'));
      return el('div', {
        className: 'gm-phase-pill' + (isCur ? ' is-current' : ''),
        title: `${i + 1}. ${p.name} (${dateSpan})`
      },
        el('span', { className: 'gm-phase-pill-name' }, `${isCur ? '▸ ' : ''}${i + 1}. ${p.name}`),
        el('span', { className: 'gm-phase-pill-dates mono' }, dateSpan)
      );
    });
    if (goal.targetDate) {
      pills.push(el('div', { className: 'gm-phase-target', title: `Target Date: ${goal.targetDate}` },
        el('span', { className: 'gm-phase-pill-name' }, '◆ Target'),
        el('span', { className: 'gm-phase-pill-dates mono' }, formatDateNice(goal.targetDate, false))
      ));
    }
    strip.replaceChildren(...pills);
  }

  // Ordered phase rows
  const listEl = byId('gm-phases-list');
  if (phases.length === 0) {
    listEl.replaceChildren(el('p', { className: 'muted txt-xs m-0' }, 'No phases yet. Add chapters (e.g., Foundation, Practice, Revision) to project horizon markers onto your calendar.'));
  } else {
    listEl.replaceChildren(...phases.map((p, idx) => {
      const isCur = curInfo && curInfo.phase.id === p.id;
      const dateSpan = p.startDate && p.endDate
        ? `${p.startDate} → ${p.endDate}`
        : (p.startDate ? `Starts ${p.startDate}` : (p.endDate ? `Ends ${p.endDate}` : 'Dates optional'));
      return el('div', { className: 'gm-phase-row between align-start' + (isCur ? ' is-current' : '') },
        el('div', { className: 'min-w-0 flex-1' },
          el('div', { className: 'row-wrap gap-xs' },
            el('span', { className: 'gm-domain-name' }, `${idx + 1}. ${p.name}`),
            isCur && el('span', { className: 'tag-pill tag-domain' }, 'Current'),
            el('span', { className: 'muted txt-xs mono' }, dateSpan)
          ),
          p.focusNote && el('p', { className: 'gm-phase-note' }, p.focusNote)
        ),
        el('div', { className: 'row gap-xs' },
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: locked, dataset: { gmEditPhase: p.id } }, 'Edit'),
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: locked, dataset: { gmDeletePhase: p.id }, 'aria-label': `Remove phase ${p.name}` }, 'Remove')
        )
      );
    }));
  }

  // Inline Phase add/edit form
  const form = byId('gm-phase-form');
  form.hidden = !gm.phaseFormOpen || isGoalTerminal(goal);
  if (!form.hidden) {
    const isEdit = Boolean(gm.editingPhaseId);
    byId('gm-phase-form-title').textContent = isEdit ? 'Edit Goal Phase' : 'Add Goal Phase';
    const saveBtn = byButton('btn-gm-phase-save');
    saveBtn.textContent = isEdit ? 'Save Phase' : 'Add Phase';
    saveBtn.disabled = readOnly;
    byInput('gm-phase-name').readOnly = readOnly;
    byInput('gm-phase-note').readOnly = readOnly;
    byInput('gm-phase-start').disabled = readOnly;
    byInput('gm-phase-end').disabled = readOnly;
  }
}

function renderGoalCyclesSection(track: ReadonlyGoalRecord, readOnly: boolean): void {
  const sec = byId('gm-cycles-section');
  const isTrack = track.kind === 'track';
  sec.hidden = !isTrack;
  if (!isTrack) return;

  const cycles = Array.isArray(track.cycles) ? track.cycles : [];
  const atCap = cycles.length >= MAX_CYCLES_PER_TRACK;
  const locked = readOnly || isGoalTerminal(track);
  byId('gm-cycle-count').textContent = `${cycles.length}/${MAX_CYCLES_PER_TRACK}`;
  const addBtn = byButton('btn-gm-cycle-add');
  addBtn.disabled = locked || atCap;
  addBtn.setAttribute('aria-expanded', String(gm.cycleFormOpen && !locked));
  addBtn.title = isGoalTerminal(track)
    ? 'Restore Track to edit cycles'
    : (atCap ? `Limit of ${MAX_CYCLES_PER_TRACK} cycles per Track reached` : 'Add a weekly cadence cycle');

  const listEl = byId('gm-cycles-list');
  if (cycles.length === 0) {
    listEl.replaceChildren(el('p', { className: 'muted txt-xs m-0' }, 'No cycles yet. Add a cycle (e.g., Q1 2027 · 4 days/wk) to track steady cadence and freeze periodic summaries without retiring this Track.'));
  } else {
    listEl.replaceChildren(...cycles.map((cy) => {
      const isClosed = cy.status === 'closed';
      const dateSpan = cy.startDate && cy.endDate
        ? `${cy.startDate} → ${cy.endDate}`
        : (cy.startDate ? `From ${cy.startDate}` : (cy.endDate ? `Until ${cy.endDate}` : 'Open dates'));
      const stats = !isClosed ? computeCycleStats(state, track, cy, activeDateKey) : null;
      return el('div', { className: 'gm-cycle-row col' + (isClosed ? ' is-closed' : ' is-active') },
        el('div', { className: 'between align-start gap-xs' },
          el('div', { className: 'min-w-0 flex-1' },
            el('div', { className: 'row-wrap gap-xs' },
              el('span', { className: 'gm-domain-name' }, cy.name),
              el('span', { className: 'tag-pill' + (isClosed ? '' : ' tag-domain') }, isClosed ? 'Closed' : 'Active'),
              el('span', { className: 'gm-cycle-meta mono' }, dateSpan)
            ),
            el('span', { className: 'gm-cycle-meta mono' }, (isClosed || !stats)
              ? `Target ${cy.weeklyTargetDays}d/wk · ${cy.weeklyTargetBlocks} blk/wk`
              : `This week ${stats.weekDays}/${cy.weeklyTargetDays}d · ${stats.weekBlocks}/${cy.weeklyTargetBlocks} blk · Total ${formatDurationCompact(stats.totalMinutes)}`)
          ),
          el('div', { className: 'row gap-xs' },
            !isClosed && el('button', { type: 'button', className: 'btn-sage-soft btn-xs', disabled: locked, dataset: { gmCloseCycle: cy.id } }, 'Close'),
            !isClosed && el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: locked, dataset: { gmEditCycle: cy.id } }, 'Edit'),
            el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: locked, dataset: { gmDeleteCycle: cy.id }, 'aria-label': `Remove cycle ${cy.name}` }, 'Remove')
          )
        ),
        isClosed && cy.pattaSnapshot && el('div', { className: 'gm-plate' }, buildCompletionPlate(track, null, { snapOverride: cy.pattaSnapshot, closedAt: cy.closedAt, title: `${cy.name} Snapshot` }))
      );
    }));
  }

  const form = byId('gm-cycle-form');
  form.hidden = !gm.cycleFormOpen || isGoalTerminal(track);
  if (!form.hidden) {
    const isEdit = Boolean(gm.editingCycleId);
    byId('gm-cycle-form-title').textContent = isEdit ? 'Edit Track Cycle' : 'Add Track Cycle';
    const saveBtn = byButton('btn-gm-cycle-save');
    saveBtn.textContent = isEdit ? 'Save Cycle' : 'Add Cycle';
    saveBtn.disabled = readOnly;
    byInput('gm-cycle-name').readOnly = readOnly;
    byInput('gm-cycle-start').disabled = readOnly;
    byInput('gm-cycle-end').disabled = readOnly;
    byInput('gm-cycle-target-days').readOnly = readOnly;
    byInput('gm-cycle-target-blocks').readOnly = readOnly;
  }

  const closePanel = byId('gm-cycle-close-panel');
  const closingCy = gm.closingCycleId ? (cycles.find((cy) => cy.id === gm.closingCycleId && cy.status === 'active') || null) : null;
  closePanel.hidden = !closingCy || isGoalTerminal(track);
  if (!closePanel.hidden && closingCy) {
    const st = computeCycleStats(state, track, closingCy, activeDateKey);
    byId('gm-cycle-close-title').textContent = `Close "${closingCy.name}"`;
    byId('gm-cycle-close-preview').textContent = `${formatDurationCompact(st.totalMinutes)} focused · ${st.totalBlocks} ${st.totalBlocks === 1 ? 'block' : 'blocks'} · ${st.activeDays} active ${st.activeDays === 1 ? 'day' : 'days'}`;
    byTextArea('gm-cycle-close-reflection').readOnly = readOnly;
    byButton('btn-gm-cycle-close-confirm').disabled = readOnly || (storage.getMode() === 'idb' && !storage.isAllDaysHydrated());
  }
}

function renderGoalArchiveGallery(plates: readonly CompletedArchivePlate[]): void {
  const gallery = byId('gm-archive-gallery');
  if (plates.length === 0) {
    gallery.replaceChildren(el('div', { className: 'gm-archive-empty' }, 'No archived plates yet. Complete a Goal or close a Track Cycle to freeze a permanent summary card here.'));
    return;
  }
  gallery.replaceChildren(...plates.map((pl) => el('div', { className: 'gm-plate', dataset: { accent: pl.accentToken } },
    buildCompletionPlate(null, null, {
      snapOverride: pl.snapshot,
      closedAt: pl.closedAt,
      title: pl.title,
      subtitle: pl.subtitle,
      actionBtn: el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { gmOpenPlateGoal: pl.goalId } }, pl.kind === 'goal' ? 'Inspect' : 'Open Track')
    })
  )));
}

function renderGoalManagerTabList(effectiveGoal: ReadonlyGoalRecord, readOnly: boolean): void {
  const ordered = orderedGoalsList();
  byId('gm-goal-list').replaceChildren(...ordered.map((g) => {
    const sel = !gm.creating && g.id === effectiveGoal.id;
    const isTrack = g.kind === 'track';
    const isTerm = isGoalTerminal(g);
    const meta = getGoalStatusMeta(g.status);
    return el('button', {
      type: 'button',
      'aria-pressed': String(sel),
      className: 'gm-tab row gap-xs' + (sel ? ' is-selected' : '') + (isTerm ? ' is-archived' : ''),
      dataset: { gmGoalId: g.id, accent: sanitizeAccentToken(g.accentToken, g.kind) },
      title: `${g.name} (${meta.label} ${isTrack ? 'Track' : 'Goal'})`
    },
      el('span', { className: 'gm-state-glyph', 'aria-hidden': 'true' }, meta.glyph),
      el('span', null, g.name),
      g.status !== 'active' && el('span', { className: 'txt-xs muted' }, `(${meta.label})`)
    );
  }));
  const newGoalBtn = byButton('btn-gm-new');
  const goalsAtCap = state.goals.length >= MAX_GOALS;
  newGoalBtn.disabled = readOnly || goalsAtCap;
  newGoalBtn.title = goalsAtCap ? `Limit of ${MAX_GOALS} Goals/Tracks reached (delete an unreferenced archived item first)` : 'Create a new Goal or Track';
  byId('gm-create-panel').hidden = !gm.creating;
  byId('gm-edit-panel').hidden = gm.creating;
}

function renderGoalDetailsAndActions(
  g: ReadonlyGoalRecord,
  stats: GoalCompletionStats,
  readOnly: boolean,
  syncInputs: boolean,
  historyLoading: boolean
): void {
  const statusMeta = getGoalStatusMeta(g.status);
  const kindWord = g.kind === 'track' ? 'Track' : 'Goal';
  const accentTok = sanitizeAccentToken(g.accentToken, g.kind);
  byId('gm-edit-panel').setAttribute('data-accent', accentTok);

  const badgeEl = byId('gm-status-badge');
  badgeEl.className = `gm-state-badge ${statusMeta.badgeClass}`;
  byId('gm-status-glyph').textContent = statusMeta.glyph;
  const resumeSuffix = (g.status === 'paused' && g.pauseState?.resumeDate) ? ` · Resume ${formatDateNice(g.pauseState.resumeDate, false)}` : '';
  byId('gm-status-label').textContent = `${statusMeta.label} ${kindWord}${resumeSuffix}`;

  const isArc = isGoalTerminal(g);
  setActiveTab('gm-edit-kind-goal', g.kind === 'goal', 'aria-pressed');
  setActiveTab('gm-edit-kind-track', g.kind === 'track', 'aria-pressed');
  const kindGoalBtn = byButton('gm-edit-kind-goal');
  const kindTrackBtn = byButton('gm-edit-kind-track');
  kindGoalBtn.disabled = readOnly || isArc;
  kindTrackBtn.disabled = readOnly || isArc;
  kindGoalBtn.title = isArc ? 'Restore item to change type' : 'Set as Goal';
  kindTrackBtn.title = isArc ? 'Restore item to change type' : 'Set as Track';

  const editNameInp = byInput('gm-edit-name');
  const editStartInp = byInput('gm-edit-start-date');
  const editDateInp = byInput('gm-edit-date');
  const editTentInp = byInput('gm-edit-tentative');
  editNameInp.readOnly = readOnly;
  editTentInp.readOnly = readOnly;
  editStartInp.disabled = readOnly;
  editDateInp.disabled = readOnly;
  if (syncInputs) {
    editNameInp.value = g.name;
    editStartInp.value = g.startDate || '';
    editDateInp.value = g.targetDate || '';
    editTentInp.value = g.tentative || '';
  }

  const isContext = g.id === state.workspace.activeGoalContextId;
  const openPeers = state.goals.filter((item) => item.id !== g.id && !isGoalTerminal(item));
  const canLeaveFocus = !isContext || openPeers.length > 0;
  const hasHistory = stats.referencedBlocks > 0;

  byId('gm-accent-picker').querySelectorAll<HTMLButtonElement>('[data-gm-accent]').forEach((btn) => {
    const isSel = getData(btn, 'gmAccent') === accentTok;
    btn.classList.toggle('is-active', isSel);
    btn.setAttribute('aria-pressed', String(isSel));
    btn.disabled = readOnly;
  });

  byButton('btn-gm-save').disabled = readOnly;
  const activateBtn = byButton('btn-gm-activate');
  activateBtn.hidden = isContext || g.status === 'completed';
  activateBtn.disabled = readOnly;

  const compBtn = byButton('btn-gm-companion');
  const showCompBtn = g.kind === 'track' && !isArc && !isContext;
  compBtn.hidden = !showCompBtn;
  if (showCompBtn) {
    compBtn.disabled = readOnly;
    compBtn.textContent = g.status === 'active' ? 'Remove Companion' : 'Add Companion';
  }

  const pauseBtn = byButton('btn-gm-pause');
  pauseBtn.hidden = isArc || (!canLeaveFocus && g.status !== 'paused');
  pauseBtn.disabled = readOnly;
  pauseBtn.textContent = g.status === 'paused' ? 'Edit Pause' : 'Pause';
  pauseBtn.setAttribute('aria-expanded', String(gm.pauseOpen));

  const planBtn = byButton('btn-gm-plan');
  planBtn.hidden = g.status !== 'paused';
  planBtn.disabled = readOnly;

  const completeBtn = byButton('btn-gm-complete');
  completeBtn.hidden = g.kind !== 'goal' || isArc || !canLeaveFocus;
  completeBtn.disabled = readOnly;
  completeBtn.setAttribute('aria-expanded', String(gm.completeOpen));

  const archiveBtn = byButton('btn-gm-archive');
  archiveBtn.hidden = isContext || isArc;
  archiveBtn.disabled = readOnly;
  const restoreBtn = byButton('btn-gm-restore');
  restoreBtn.hidden = !isArc;
  restoreBtn.disabled = readOnly;

  const delBtn = byButton('btn-gm-delete');
  delBtn.hidden = !isArc || state.goals.length <= 1;
  delBtn.disabled = readOnly || hasHistory || historyLoading;
  delBtn.textContent = gm.confirmDeleteId === g.id ? 'Confirm Delete' : 'Delete';
  delBtn.title = historyLoading
    ? 'Loading full history to check logged sessions…'
    : (hasHistory
        ? `Protected: ${stats.referencedBlocks} logged ${stats.referencedBlocks === 1 ? 'session references' : 'sessions reference'} this item`
        : 'Permanently delete this unreferenced archived item');

  const guardNote = byId('gm-delete-guard-note');
  const showGuard = isArc && hasHistory;
  guardNote.hidden = !showGuard;
  if (showGuard) {
    guardNote.textContent = `History protected: ${stats.referencedBlocks} ${stats.referencedBlocks === 1 ? 'block references' : 'blocks reference'} "${g.name}". Keep it ${statusMeta.label} so past Daylines and exports stay intact.`;
  }
}

function renderGoalLifecycleSubpanels(
  g: ReadonlyGoalRecord,
  stats: GoalCompletionStats,
  readOnly: boolean,
  syncInputs: boolean,
  historyLoading: boolean
): void {
  const isArc = isGoalTerminal(g);
  const pauseSum = byId('gm-pause-summary');
  const showPauseSum = g.status === 'paused' && !gm.pauseOpen && Boolean(g.pauseState?.note || g.pauseState?.resumeDate);
  pauseSum.hidden = !showPauseSum;
  if (showPauseSum) {
    byId('gm-pause-summary-title').textContent = g.pauseState?.resumeDate
      ? `Paused · Resume ${formatDateNice(g.pauseState.resumeDate, false)}`
      : 'Where I Left Off';
    const sumNote = byId('gm-pause-summary-note');
    sumNote.hidden = !g.pauseState?.note;
    if (g.pauseState?.note) sumNote.textContent = g.pauseState.note;
    const lastDom = findLastTouchedDomainForGoal(state, g);
    const noteBtn = byId('btn-gm-open-last-note');
    noteBtn.hidden = !lastDom;
    if (lastDom) noteBtn.textContent = `Open ${lastDom.name} Note`;
  }

  const pausePanel = byId('gm-pause-panel');
  const showPause = gm.pauseOpen && !isArc;
  pausePanel.hidden = !showPause;
  if (showPause) {
    const resumeInp = byInput('gm-pause-resume-date');
    const noteInp = byInput('gm-pause-note');
    resumeInp.disabled = readOnly;
    noteInp.readOnly = readOnly;
    byButton('btn-gm-pause-confirm').disabled = readOnly;
    if (syncInputs) {
      resumeInp.value = g.pauseState?.resumeDate || '';
      noteInp.value = g.pauseState?.note || '';
    }
  }

  const compPanel = byId('gm-complete-panel');
  const showComp = gm.completeOpen && g.kind === 'goal' && !isArc;
  compPanel.hidden = !showComp;
  if (showComp) {
    byId('gm-complete-preview').textContent = `${formatDurationCompact(stats.totalMinutes)} focused · ${stats.totalBlocks} ${stats.totalBlocks === 1 ? 'block' : 'blocks'} · ${stats.activeDays} active ${stats.activeDays === 1 ? 'day' : 'days'}`;
    byTextArea('gm-complete-reflection').readOnly = readOnly;
    byButton('btn-gm-complete-confirm').disabled = readOnly || historyLoading;
  }

  const plateEl = byId('gm-completion-plate');
  const showPlate = g.status === 'completed';
  plateEl.hidden = !showPlate;
  if (showPlate) {
    plateEl.replaceChildren(buildCompletionPlate(g, stats));
  }
}

function renderGoalDomainsSection(g: ReadonlyGoalRecord, stats: GoalCompletionStats, readOnly: boolean): void {
  const activeDomains = g.domains.filter((d) => !d.archived);
  const archivedDomains = g.domains.filter((d) => d.archived);
  const showPosture = getRailModules(state).posture;
  byId('gm-domains-kicker').textContent = showPosture ? 'Focus Domains (Posture Default & Stable Key)' : 'Focus Domains (Stable Key)';
  byId('gm-domain-count').textContent = `${activeDomains.length} active`;
  const addPosBtn = byButton('btn-gm-add-posture');
  addPosBtn.hidden = !showPosture;
  addPosBtn.disabled = readOnly;
  addPosBtn.textContent = gm.addDomainPosture === 'standing' ? 'Standing' : 'Seated';
  const domainsAtCap = g.domains.length >= MAX_DOMAINS_PER_GOAL;
  const addDomInp = byInput('gm-add-domain-input');
  addDomInp.disabled = domainsAtCap;
  addDomInp.readOnly = readOnly;
  const addDomBtn = byButton('btn-gm-add-domain');
  addDomBtn.disabled = readOnly || domainsAtCap;
  addDomBtn.title = domainsAtCap ? `Limit of ${MAX_DOMAINS_PER_GOAL} domains (including archived) reached` : 'Add Focus Domain';

  byId('gm-domain-list').replaceChildren(...activeDomains.map((d) => {
    const isRenaming = !readOnly && gm.renamingDomainId === d.id;
    const domUsed = stats.referencedDomainIds.has(d.id);
    return el('div', { className: 'gm-domain-row between' },
      isRenaming
        ? el('input', {
            type: 'text',
            className: 'text-field gm-domain-input flex-1',
            value: d.name,
            maxLength: 40,
            dataset: { gmRenameInput: d.id },
            'aria-label': 'Rename Focus Domain'
          })
        : el('span', { className: 'gm-domain-name flex-1', title: d.name }, d.name),
      el('div', { className: 'row gap-xs' },
        !isRenaming && showPosture && el('button', {
          type: 'button',
          className: 'btn-xs' + (d.defaultPosture === 'standing' ? ' btn-sage-soft' : ''),
          disabled: readOnly,
          dataset: { gmTogglePosture: d.id },
          title: 'Toggle default Seated / Standing posture'
        }, d.defaultPosture === 'standing' ? 'Standing' : 'Seated'),
        isRenaming
          ? el('button', { type: 'button', className: 'btn-sage btn-xs', dataset: { gmSaveRename: d.id } }, 'Save')
          : el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { gmStartRename: d.id } }, 'Rename'),
        isRenaming
          ? el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { gmCancelRename: d.id } }, 'Cancel')
          : el('button', {
              type: 'button',
              className: 'btn-ghost btn-xs',
              disabled: readOnly || activeDomains.length <= 1,
              dataset: { gmArchiveDomain: d.id },
              title: activeDomains.length <= 1
                ? 'Each Goal/Track needs at least 1 active Domain'
                : (domUsed ? 'Soft-archive Focus Domain (logged sessions remain intact)' : 'Archive Focus Domain')
            }, 'Archive')
      )
    );
  }));

  const arcBox = byId('gm-archived-domains');
  arcBox.hidden = archivedDomains.length === 0;
  if (archivedDomains.length > 0) {
    arcBox.replaceChildren(
      el('span', { className: 'kicker' }, `Archived Domains (${archivedDomains.length})`),
      ...archivedDomains.map((d) =>
        el('div', { className: 'gm-domain-row between' },
          el('span', { className: 'gm-domain-name muted flex-1' }, d.name),
          el('button', { type: 'button', className: 'btn-xs', disabled: readOnly, dataset: { gmRestoreDomain: d.id } }, 'Restore')
        )
      )
    );
  }
}

export function renderGoalManager(syncInputs = true): void {
  const modal = byId('goal-manager-modal');
  if (modal.hidden) return;
  ensureModalMounted('goal-manager-modal');

  const isArchive = gm.viewMode === 'archive';
  const plates = getCompletedArchivePlates(state);
  setActiveTab('btn-gm-view-manage', !isArchive);
  setActiveTab('btn-gm-view-archive', isArchive);
  byId('gm-archive-count').textContent = `${plates.length} ${plates.length === 1 ? 'plate' : 'plates'}`;
  byId('gm-rail-bar').hidden = isArchive;
  byId('gm-manage-body').hidden = isArchive;
  byId('gm-archive-body').hidden = !isArchive;
  if (isArchive) {
    renderGoalArchiveGallery(plates);
    return;
  }

  const readOnly = storage.getMode() === 'readonly';
  const effectiveGoal = (gm.selectedGoalId && findGoalById(gm.selectedGoalId)) || getActiveGoal();
  renderGoalManagerTabList(effectiveGoal, readOnly);

  if (gm.creating) {
    setActiveTab('gm-new-kind-goal', gm.newKind === 'goal', 'aria-pressed');
    setActiveTab('gm-new-kind-track', gm.newKind === 'track', 'aria-pressed');
    byInput('gm-new-name').readOnly = readOnly;
    byInput('gm-new-domain').readOnly = readOnly;
    byInput('gm-new-tentative').readOnly = readOnly;
    byInput('gm-new-date').disabled = readOnly;
    byButton('btn-gm-create-save').disabled = readOnly;
    return;
  }

  const stats = computeGoalCompletionStats(state, effectiveGoal);
  const historyLoading = storage.getMode() === 'idb' && !storage.isAllDaysHydrated();
  renderGoalDetailsAndActions(effectiveGoal, stats, readOnly, syncInputs, historyLoading);
  renderGoalLifecycleSubpanels(effectiveGoal, stats, readOnly, syncInputs, historyLoading);
  renderGoalPhasesSection(effectiveGoal, readOnly);
  renderGoalCyclesSection(effectiveGoal, readOnly);
  renderGoalDomainsSection(effectiveGoal, stats, readOnly);
}
