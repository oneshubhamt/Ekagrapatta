/* =========================================================================
 * 5A. MODAL RENDERERS (GOAL MANAGER, SETTINGS/GUIDE & MANUAL LOG)
 * ========================================================================= */
function buildCompletionPlate(goal, liveStats, opts = {}) {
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
  const closedStr = closedAt ? formatDateNice(localDateKey(new Date(closedAt)), false) : '';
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

function renderGoalPhasesSection(goal, readOnly) {
  const sec = byId('gm-phases-section');
  const isGoal = goal.kind === 'goal';
  sec.hidden = !isGoal;
  if (!isGoal) return;

  const phases = Array.isArray(goal.phases) ? goal.phases : [];
  const curInfo = getCurrentGoalPhase(goal, activeDateKey);
  const atCap = phases.length >= MAX_PHASES_PER_GOAL;
  const locked = readOnly || isGoalTerminal(goal);
  byId('gm-phase-count').textContent = `${phases.length}/${MAX_PHASES_PER_GOAL}`;
  const addBtn = byId('btn-gm-phase-add');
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
    byId('btn-gm-phase-save').textContent = isEdit ? 'Save Phase' : 'Add Phase';
    byId('btn-gm-phase-save').disabled = readOnly;
    byId('gm-phase-name').readOnly = readOnly;
    byId('gm-phase-note').readOnly = readOnly;
    byId('gm-phase-start').disabled = readOnly;
    byId('gm-phase-end').disabled = readOnly;
  }
}

function renderGoalCyclesSection(track, readOnly) {
  const sec = byId('gm-cycles-section');
  const isTrack = track.kind === 'track';
  sec.hidden = !isTrack;
  if (!isTrack) return;

  const cycles = Array.isArray(track.cycles) ? track.cycles : [];
  const atCap = cycles.length >= MAX_CYCLES_PER_TRACK;
  const locked = readOnly || isGoalTerminal(track);
  byId('gm-cycle-count').textContent = `${cycles.length}/${MAX_CYCLES_PER_TRACK}`;
  const addBtn = byId('btn-gm-cycle-add');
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
            el('span', { className: 'gm-cycle-meta mono' }, isClosed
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
    byId('btn-gm-cycle-save').textContent = isEdit ? 'Save Cycle' : 'Add Cycle';
    byId('btn-gm-cycle-save').disabled = readOnly;
    byId('gm-cycle-name').readOnly = readOnly;
    byId('gm-cycle-start').disabled = readOnly;
    byId('gm-cycle-end').disabled = readOnly;
    byId('gm-cycle-target-days').readOnly = readOnly;
    byId('gm-cycle-target-blocks').readOnly = readOnly;
  }

  const closePanel = byId('gm-cycle-close-panel');
  const closingCy = gm.closingCycleId ? cycles.find((cy) => cy.id === gm.closingCycleId && cy.status === 'active') : null;
  closePanel.hidden = !closingCy || isGoalTerminal(track);
  if (!closePanel.hidden) {
    const st = computeCycleStats(state, track, closingCy, activeDateKey);
    byId('gm-cycle-close-title').textContent = `Close "${closingCy.name}"`;
    byId('gm-cycle-close-preview').textContent = `${formatDurationCompact(st.totalMinutes)} focused · ${st.totalBlocks} ${st.totalBlocks === 1 ? 'block' : 'blocks'} · ${st.activeDays} active ${st.activeDays === 1 ? 'day' : 'days'}`;
    byId('gm-cycle-close-reflection').readOnly = readOnly;
    byId('btn-gm-cycle-close-confirm').disabled = readOnly || (storage.getMode() === 'idb' && !storage.isAllDaysHydrated());
  }
}

function renderGoalManager(syncInputs = true) {
  const modal = byId('goal-manager-modal');
  if (modal.hidden) return;

  const isArchive = gm.viewMode === 'archive';
  const plates = getCompletedArchivePlates(state);
  setActiveTab('btn-gm-view-manage', !isArchive);
  setActiveTab('btn-gm-view-archive', isArchive);
  byId('gm-archive-count').textContent = `${plates.length} ${plates.length === 1 ? 'plate' : 'plates'}`;
  byId('gm-rail-bar').hidden = isArchive;
  byId('gm-manage-body').hidden = isArchive;
  byId('gm-archive-body').hidden = !isArchive;
  if (isArchive) {
    const gallery = byId('gm-archive-gallery');
    if (plates.length === 0) {
      gallery.replaceChildren(el('div', { className: 'gm-archive-empty' }, 'No archived plates yet. Complete a Goal or close a Track Cycle to freeze a permanent summary card here.'));
    } else {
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
    return;
  }

  const ordered = orderedGoalsList();
  if (!findGoalById(gm.selectedGoalId)) gm.selectedGoalId = getActiveGoal().id;

  byId('gm-goal-list').replaceChildren(...ordered.map((g) => {
    const sel = !gm.creating && g.id === gm.selectedGoalId;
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

  const readOnly = storage.getMode() === 'readonly';
  const newGoalBtn = byId('btn-gm-new');
  const goalsAtCap = state.goals.length >= MAX_GOALS;
  newGoalBtn.disabled = readOnly || goalsAtCap;
  newGoalBtn.title = goalsAtCap ? `Limit of ${MAX_GOALS} Goals/Tracks reached (delete an unreferenced archived item first)` : 'Create a new Goal or Track';
  byId('gm-create-panel').hidden = !gm.creating;
  byId('gm-edit-panel').hidden = gm.creating;

  if (gm.creating) {
    setActiveTab('gm-new-kind-goal', gm.newKind === 'goal', 'aria-pressed');
    setActiveTab('gm-new-kind-track', gm.newKind === 'track', 'aria-pressed');
    byId('gm-new-name').readOnly = readOnly;
    byId('gm-new-domain').readOnly = readOnly;
    byId('gm-new-tentative').readOnly = readOnly;
    byId('gm-new-date').disabled = readOnly;
    byId('btn-gm-create-save').disabled = readOnly;
    return;
  }

  const g = findGoalById(gm.selectedGoalId) || getActiveGoal();
  const statusMeta = getGoalStatusMeta(g.status);
  const kindWord = g.kind === 'track' ? 'Track' : 'Goal';
  const accentTok = sanitizeAccentToken(g.accentToken, g.kind);
  const editPanel = byId('gm-edit-panel');
  editPanel.setAttribute('data-accent', accentTok);

  const badgeEl = byId('gm-status-badge');
  badgeEl.className = `gm-state-badge ${statusMeta.badgeClass}`;
  byId('gm-status-glyph').textContent = statusMeta.glyph;
  const resumeSuffix = (g.status === 'paused' && g.pauseState?.resumeDate) ? ` · Resume ${formatDateNice(g.pauseState.resumeDate, false)}` : '';
  byId('gm-status-label').textContent = `${statusMeta.label} ${kindWord}${resumeSuffix}`;

  const isArc = isGoalTerminal(g);
  setActiveTab('gm-edit-kind-goal', g.kind === 'goal', 'aria-pressed');
  setActiveTab('gm-edit-kind-track', g.kind === 'track', 'aria-pressed');
  byId('gm-edit-kind-goal').disabled = readOnly || isArc;
  byId('gm-edit-kind-track').disabled = readOnly || isArc;
  byId('gm-edit-kind-goal').title = isArc ? 'Restore item to change type' : 'Set as Goal';
  byId('gm-edit-kind-track').title = isArc ? 'Restore item to change type' : 'Set as Track';

  const editNameInp = byId('gm-edit-name');
  const editStartInp = byId('gm-edit-start-date');
  const editDateInp = byId('gm-edit-date');
  const editTentInp = byId('gm-edit-tentative');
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
  const stats = computeGoalCompletionStats(state, g);
  const hasHistory = stats.referencedBlocks > 0;

  byId('gm-accent-picker').querySelectorAll('[data-gm-accent]').forEach((btn) => {
    const isSel = btn.dataset.gmAccent === accentTok;
    btn.classList.toggle('is-active', isSel);
    btn.setAttribute('aria-pressed', String(isSel));
    btn.disabled = readOnly;
  });

  byId('btn-gm-save').disabled = readOnly;
  byId('btn-gm-activate').hidden = isContext || g.status === 'completed';
  byId('btn-gm-activate').disabled = readOnly;

  const compBtn = byId('btn-gm-companion');
  const showCompBtn = g.kind === 'track' && !isArc && !isContext;
  compBtn.hidden = !showCompBtn;
  if (showCompBtn) {
    compBtn.disabled = readOnly;
    compBtn.textContent = g.status === 'active' ? 'Remove Companion' : 'Add Companion';
  }

  const pauseBtn = byId('btn-gm-pause');
  pauseBtn.hidden = isArc || (!canLeaveFocus && g.status !== 'paused');
  pauseBtn.disabled = readOnly;
  pauseBtn.textContent = g.status === 'paused' ? 'Edit Pause' : 'Pause';
  pauseBtn.setAttribute('aria-expanded', String(gm.pauseOpen));

  const planBtn = byId('btn-gm-plan');
  planBtn.hidden = g.status !== 'paused';
  planBtn.disabled = readOnly;

  const completeBtn = byId('btn-gm-complete');
  completeBtn.hidden = g.kind !== 'goal' || isArc || !canLeaveFocus;
  completeBtn.disabled = readOnly;
  completeBtn.setAttribute('aria-expanded', String(gm.completeOpen));

  byId('btn-gm-archive').hidden = isContext || isArc;
  byId('btn-gm-archive').disabled = readOnly;
  byId('btn-gm-restore').hidden = !isArc;
  byId('btn-gm-restore').disabled = readOnly;

  const historyLoading = storage.getMode() === 'idb' && !storage.isAllDaysHydrated();
  const delBtn = byId('btn-gm-delete');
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

  // Warm Pause Breadcrumb summary (when paused with breadcrumb or resume date)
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

  // Inline Pause panel
  const pausePanel = byId('gm-pause-panel');
  const showPause = gm.pauseOpen && !isArc;
  pausePanel.hidden = !showPause;
  if (showPause) {
    byId('gm-pause-resume-date').disabled = readOnly;
    byId('gm-pause-note').readOnly = readOnly;
    byId('btn-gm-pause-confirm').disabled = readOnly;
    if (syncInputs) {
      byId('gm-pause-resume-date').value = g.pauseState?.resumeDate || '';
      byId('gm-pause-note').value = g.pauseState?.note || '';
    }
  }

  // Inline Completion composer
  const compPanel = byId('gm-complete-panel');
  const showComp = gm.completeOpen && g.kind === 'goal' && !isArc;
  compPanel.hidden = !showComp;
  if (showComp) {
    byId('gm-complete-preview').textContent = `${formatDurationCompact(stats.totalMinutes)} focused · ${stats.totalBlocks} ${stats.totalBlocks === 1 ? 'block' : 'blocks'} · ${stats.activeDays} active ${stats.activeDays === 1 ? 'day' : 'days'}`;
    byId('gm-complete-reflection').readOnly = readOnly;
    byId('btn-gm-complete-confirm').disabled = readOnly || historyLoading;
  }

  // Frozen / Live Completion Summary Plate
  const plateEl = byId('gm-completion-plate');
  const showPlate = g.status === 'completed';
  plateEl.hidden = !showPlate;
  if (showPlate) {
    plateEl.replaceChildren(buildCompletionPlate(g, stats));
  }

  // Goal Phases & Track Cycles sections
  renderGoalPhasesSection(g, readOnly);
  renderGoalCyclesSection(g, readOnly);

  // Focus Domains
  const activeDomains = g.domains.filter((d) => !d.archived);
  const archivedDomains = g.domains.filter((d) => d.archived);
  const showPosture = getRailModules(state).posture;
  byId('gm-domains-kicker').textContent = showPosture ? 'Focus Domains (Posture Default & Stable Key)' : 'Focus Domains (Stable Key)';
  byId('gm-domain-count').textContent = `${activeDomains.length} active`;
  const addPosBtn = byId('btn-gm-add-posture');
  addPosBtn.hidden = !showPosture;
  addPosBtn.disabled = readOnly;
  addPosBtn.textContent = gm.addDomainPosture === 'standing' ? 'Standing' : 'Seated';
  const domainsAtCap = g.domains.length >= MAX_DOMAINS_PER_GOAL;
  const addDomInp = byId('gm-add-domain-input');
  addDomInp.disabled = domainsAtCap;
  addDomInp.readOnly = readOnly;
  byId('btn-gm-add-domain').disabled = readOnly || domainsAtCap;
  byId('btn-gm-add-domain').title = domainsAtCap ? `Limit of ${MAX_DOMAINS_PER_GOAL} domains (including archived) reached` : 'Add Focus Domain';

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


function buildFloorModeRows(profile, unit, readOnly) {
  const u = sanitizeFloorUnit(unit);
  const isRel = profile.modeCalc === 'relative';
  const fMin = clampInt(state.config.focusMin, 1, 180, 25);
  const step = u === 'minutes' ? 15 : 1;
  const maxVal = u === 'minutes' ? 720 : 16;
  const minStd = u === 'minutes' ? 15 : 1;
  const stdVal = snapFloorVal(profile.modes?.standard, u, minStd, DEFAULT_FLOOR_MODES[u].standard);
  const minLightOff = Math.max(u === 'minutes' ? -360 : -15, -stdVal);
  const maxSprintOff = Math.min(u === 'minutes' ? 360 : 15, maxVal - stdVal);
  const order = ['rest', 'light', 'standard', 'sprint'];

  return order.map((modeKey) => {
    const meta = DAY_MODE_META[modeKey];
    const isOffset = isRel && (modeKey === 'light' || modeKey === 'sprint');
    const rawVal = isOffset ? profile.offsets[modeKey] : profile.modes[modeKey];
    const resolved = computeScheduledModeFloor(profile, u, modeKey);
    const atMin = isOffset
      ? (modeKey === 'light' ? rawVal <= minLightOff : rawVal <= 0)
      : (modeKey === 'standard' || modeKey === 'sprint' ? rawVal <= minStd : rawVal <= 0);
    const atMax = isOffset
      ? (modeKey === 'light' ? rawVal >= 0 : rawVal >= maxSprintOff)
      : rawVal >= maxVal;
    const valTxt = isOffset ? formatFloorOffset(rawVal, u) : formatFloorValue(rawVal, u);
    const durHint = u === 'blocks' ? (resolved > 0 ? `~${formatDurationCompact(resolved * fMin)} at ${fMin}m` : '0m · guilt-free') : (resolved > 0 ? 'daily target' : 'guilt-free');
    const subTxt = isOffset
      ? `= ${formatFloorTargetLabel(resolved, u)}${u === 'blocks' && resolved > 0 ? ` (~${formatDurationCompact(resolved * fMin)})` : ''}`
      : durHint;
    return el('div', { className: 'fr-mode-card' },
      el('div', { className: 'fr-mode-meta' },
        el('span', { className: 'fr-mode-name' }, `${meta.glyph} ${meta.label}`),
        el('span', { className: 'fr-mode-sub mono' }, subTxt)
      ),
      el('div', { className: 'fr-ctrl' },
        el('button', { type: 'button', className: 'fr-step', disabled: readOnly || atMin, dataset: { floorModeStep: modeKey, floorStepDelta: String(-step) }, 'aria-label': `Decrease ${meta.label} floor` }, '−'),
        el('span', { className: 'fr-val mono' }, valTxt),
        el('button', { type: 'button', className: 'fr-step', disabled: readOnly || atMax, dataset: { floorModeStep: modeKey, floorStepDelta: String(step) }, 'aria-label': `Increase ${meta.label} floor` }, '+')
      )
    );
  });
}

function buildWeekRhythmChips(weekMap, readOnly) {
  const modeClsMap = { standard: '', light: ' is-light', sprint: ' is-sprint', rest: ' is-rest' };
  return WEEKDAYS.map((wd) => {
    const m = DAY_MODES.includes(weekMap?.[wd.key]) ? weekMap[wd.key] : 'standard';
    const meta = DAY_MODE_META[m];
    return el('button', {
      type: 'button',
      className: `fr-day-chip${modeClsMap[m] || ''}`,
      disabled: readOnly,
      dataset: { floorWeekDay: wd.key },
      'aria-label': `${wd.name}: ${meta.label} — tap to cycle mode`,
      title: `${wd.name}: ${meta.label} (tap to cycle)`
    },
      el('span', { className: 'fr-day-dow' }, wd.short),
      el('span', { className: 'fr-day-mode mono' }, `${meta.glyph} ${meta.short}`)
    );
  });
}

function renderSettingsFloorAndSeasons(readOnly) {
  const unit = sanitizeFloorUnit(state.config.floorUnit);
  const prof = state.config.defaultRhythm || createDefaultRhythmProfile(unit);
  const isMins = unit === 'minutes';
  const isRel = prof.modeCalc === 'relative';

  byId('settings-floor-unit-pill').textContent = `${isMins ? 'Minutes' : 'Blocks'} · ${isRel ? 'Relative' : 'Explicit'}`;
  setActiveTab('btn-floor-unit-blocks', !isMins, 'aria-pressed');
  setActiveTab('btn-floor-unit-minutes', isMins, 'aria-pressed');
  setActiveTab('btn-mode-calc-explicit', !isRel, 'aria-pressed');
  setActiveTab('btn-mode-calc-relative', isRel, 'aria-pressed');
  byId('btn-floor-unit-blocks').disabled = readOnly;
  byId('btn-floor-unit-minutes').disabled = readOnly;
  byId('btn-mode-calc-explicit').disabled = readOnly;
  byId('btn-mode-calc-relative').disabled = readOnly;

  byId('settings-floor-modes-grid').replaceChildren(...buildFloorModeRows(prof, unit, readOnly));

  const week = prof.week || DEFAULT_RHYTHM_WEEK;
  const hasCustomWeek = WEEKDAYS.some((wd) => week[wd.key] !== 'standard');
  byId('btn-reset-week-rhythm').hidden = !hasCustomWeek;
  byId('btn-reset-week-rhythm').disabled = readOnly;
  byId('settings-week-rhythm-grid').replaceChildren(...buildWeekRhythmChips(week, readOnly));

  const activeSeason = findRhythmSeasonForDate(state, activeDateKey);
  byId('settings-floor-summary').textContent = activeSeason
    ? `Active season "${activeSeason.name}" (${formatDateNice(activeSeason.startDate, false)}–${formatDateNice(activeSeason.endDate, false)}) overrides this default. Past logged days keep their locked floor.`
    : 'Tap any weekday to cycle Standard, Light, Rest, or Sprint. Past logged days keep their locked floor.';

  const seasons = Array.isArray(state.config.seasons) ? state.config.seasons : [];
  byId('settings-seasons-count').textContent = activeSeason
    ? `${seasons.length} · Active: ${activeSeason.name}`
    : `${seasons.length} ${seasons.length === 1 ? 'season' : 'seasons'}`;
  const seasonsOpen = Boolean(settingsUi.seasonsOpen);
  byId('btn-toggle-settings-seasons').setAttribute('aria-expanded', String(seasonsOpen));
  byId('settings-seasons-caret').textContent = seasonsOpen ? '▾' : '▸';
  byId('settings-seasons-body').hidden = !seasonsOpen;
  if (!seasonsOpen) return;

  byId('btn-season-add').disabled = readOnly || seasons.length >= MAX_RHYTHM_SEASONS;
  const listHost = byId('settings-seasons-list');
  if (seasons.length === 0) {
    listHost.replaceChildren(el('p', { className: 'muted txt-xs m-0' }, 'No dated rhythm seasons yet. Add a season to shift your baseline for exam sprints or lighter recovery months.'));
  } else {
    listHost.replaceChildren(...seasons.map((sn) => {
      const isNow = activeSeason && activeSeason.id === sn.id;
      const isPast = sn.endDate < activeDateKey;
      const u = sanitizeFloorUnit(sn.unit);
      const stdV = computeScheduledModeFloor(sn, u, 'standard');
      const lgtV = computeScheduledModeFloor(sn, u, 'light');
      const sprV = computeScheduledModeFloor(sn, u, 'sprint');
      const rstV = computeScheduledModeFloor(sn, u, 'rest');
      const summaryLine = `${formatDateNice(sn.startDate, false)}–${formatDateNice(sn.endDate, false)} · Std ${formatFloorValue(stdV, u)} · Lgt ${formatFloorValue(lgtV, u)} · Spr ${formatFloorValue(sprV, u)} · Rest ${formatFloorValue(rstV, u)}`;
      return el('div', { className: 'settings-list-row cue-row between' },
        el('div', { className: 'min-w-0 flex-1 col gap-xs' },
          el('div', { className: 'row-wrap gap-xs' },
            el('span', { className: 'settings-row-text', title: sn.name }, sn.name),
            isNow && el('span', { className: 'season-badge' }, 'Active'),
            isPast && el('span', { className: 'muted txt-xs' }, 'Past')
          ),
          el('span', { className: 'muted txt-xs mono' }, summaryLine),
          sn.note && el('span', { className: 'muted txt-xs ritual-row-desc' }, sn.note)
        ),
        el('div', { className: 'row gap-xs cue-row-actions' },
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { seasonEdit: sn.id } }, 'Edit'),
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { seasonDel: sn.id }, 'aria-label': `Delete season ${sn.name}` }, '×')
        )
      );
    }));
  }

  const form = byId('settings-season-form');
  form.hidden = !settingsUi.seasonFormOpen;
  if (!settingsUi.seasonFormOpen) return;

  const isEdit = Boolean(settingsUi.editingSeasonId);
  byId('settings-season-form-title').textContent = isEdit ? 'Edit Rhythm Season' : 'New Rhythm Season';
  byId('btn-season-save').textContent = isEdit ? 'Save Season' : 'Add Season';
  byId('btn-season-save').disabled = readOnly;
  byId('btn-season-clone').disabled = readOnly;
  byId('season-name-input').readOnly = readOnly;
  byId('season-start-input').disabled = readOnly;
  byId('season-end-input').disabled = readOnly;
  byId('season-note-input').readOnly = readOnly;

  const sUnit = sanitizeFloorUnit(settingsUi.seasonDraftUnit);
  const sCalc = sanitizeModeCalc(settingsUi.seasonDraftModeCalc);
  setActiveTab('btn-season-unit-blocks', sUnit === 'blocks', 'aria-pressed');
  setActiveTab('btn-season-unit-minutes', sUnit === 'minutes', 'aria-pressed');
  setActiveTab('btn-season-calc-explicit', sCalc === 'explicit', 'aria-pressed');
  setActiveTab('btn-season-calc-relative', sCalc === 'relative', 'aria-pressed');
  byId('btn-season-unit-blocks').disabled = readOnly;
  byId('btn-season-unit-minutes').disabled = readOnly;
  byId('btn-season-calc-explicit').disabled = readOnly;
  byId('btn-season-calc-relative').disabled = readOnly;

  const draftProf = getSeasonDraftProfile(sUnit);
  byId('season-modes-grid').replaceChildren(...buildFloorModeRows(draftProf, sUnit, readOnly));

  const wkChk = byId('chk-season-custom-week');
  wkChk.checked = Boolean(settingsUi.seasonDraftCustomWeek);
  wkChk.disabled = readOnly;
  const wkGrid = byId('season-week-grid');
  wkGrid.hidden = !settingsUi.seasonDraftCustomWeek;
  if (settingsUi.seasonDraftCustomWeek) {
    wkGrid.replaceChildren(...buildWeekRhythmChips(settingsUi.seasonDraftWeek || DEFAULT_RHYTHM_WEEK, readOnly));
  }
}

function renderSettingsModal() {
  const modal = byId('settings-modal');
  if (modal.hidden) return;

  const isPrefs = settingsUi.tab !== 'guide';
  setActiveTab('tab-settings-prefs', isPrefs);
  setActiveTab('tab-settings-guide', !isPrefs);
  byId('settings-panel-prefs').hidden = !isPrefs;
  byId('settings-panel-guide').hidden = isPrefs;
  if (!isPrefs) return;

  const readOnly = storage.getMode() === 'readonly';
  const isDirect = state.config.voice === 'direct';
  setActiveTab('btn-voice-calm', !isDirect, 'aria-pressed');
  setActiveTab('btn-voice-direct', isDirect, 'aria-pressed');
  byId('btn-voice-calm').disabled = readOnly;
  byId('btn-voice-direct').disabled = readOnly;
  byId('settings-voice-note').textContent = getVoiceCopy(state.config.voice).voiceNote;

  const mods = getRailModules(state);
  const anyMod = mods.posture || mods.cues || mods.sleep;
  const rs = sanitizeRailState(state.device.railState);
  setActiveTab('btn-rail-auto', rs === 'auto', 'aria-pressed');
  setActiveTab('btn-rail-open', rs === 'open', 'aria-pressed');
  setActiveTab('btn-rail-collapsed', rs === 'collapsed', 'aria-pressed');
  byId('btn-rail-auto').disabled = readOnly || !anyMod;
  byId('btn-rail-open').disabled = readOnly || !anyMod;
  byId('btn-rail-collapsed').disabled = readOnly || !anyMod;
  byId('settings-rail-note').textContent = !anyMod
    ? 'All optional modules are off — only the compact restart bar is shown.'
    : (rs === 'auto'
        ? 'Auto: collapsed in Calm mode, open in Direct mode. Clicking Hide / Expand persists your choice.'
        : (rs === 'open'
            ? 'Panel stays open across reloads until collapsed.'
            : 'Panel stays collapsed beneath the centered stage until expanded.'));

  byId('chk-mod-posture').checked = mods.posture;
  byId('chk-mod-cues').checked = mods.cues;
  byId('chk-mod-sleep').checked = mods.sleep;
  byId('chk-rest-rating-prompt').checked = state.config.restRatingPrompt !== false;
  byId('chk-mod-posture').disabled = readOnly;
  byId('chk-mod-cues').disabled = readOnly;
  byId('chk-mod-sleep').disabled = readOnly;
  byId('chk-rest-rating-prompt').disabled = readOnly;
  renderSettingsFloorAndSeasons(readOnly);

  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const win = sanitizeDayWindow(state.config.dayWindow, cut);
  const matchedRhythm = DAY_RHYTHM_PRESETS.find((p) => (
    p.dayStartMin === win.dayStartMin && p.dayEndMin === win.dayEndMin && p.dayCutoffMin === cut
  ));
  byId('settings-day-span-pill').textContent = formatDayWindowSpan(win.dayStartMin, win.dayEndMin);
  byId('settings-day-presets').querySelectorAll('[data-day-rhythm-preset]').forEach((btn) => {
    const act = Boolean(matchedRhythm && matchedRhythm.id === btn.dataset.dayRhythmPreset);
    btn.classList.toggle('is-active', act);
    btn.setAttribute('aria-pressed', String(act));
    btn.disabled = readOnly;
  });
  const startSel = byId('settings-day-start');
  const endSel = byId('settings-day-end');
  const cutSel = byId('settings-day-cutoff');
  const startHrMin = Math.floor(win.dayStartMin / 60) * 60;
  const maxAllowedEnd = 1440 + Math.min(MAX_DAY_CUTOFF_MIN, startHrMin);
  const endRangeKey = `${startHrMin}:${maxAllowedEnd}`;
  if (endSel.dataset.rangeKey !== endRangeKey) {
    endSel.dataset.rangeKey = endRangeKey;
    const endOpts = [];
    for (let m = startHrMin + 60; m <= maxAllowedEnd; m += 60) {
      endOpts.push(el('option', { value: String(m) }, formatLogicalClock(m, m > 1440)));
    }
    endSel.replaceChildren(...endOpts);
  }
  startSel.value = String(startHrMin);
  endSel.value = String(Math.ceil(win.dayEndMin / 60) * 60);
  cutSel.value = String(Math.floor(cut / 60) * 60);
  startSel.disabled = readOnly;
  endSel.disabled = readOnly;
  cutSel.disabled = readOnly;
  byId('settings-day-summary').textContent = cut > 0
    ? `Dayline shows ${formatDayWindowSpan(win.dayStartMin, win.dayEndMin)}. Sessions before ${formatMinAsClock(cut)} count toward the previous day.`
    : `Dayline shows ${formatDayWindowSpan(win.dayStartMin, win.dayEndMin)} (auto-expands if you log outside). New day starts at midnight.`;

  const scale = sanitizeTextScale(state.device.textScale);
  const scaleIdx = TEXT_SCALES.indexOf(scale);
  byId('btn-text-scale-dec').disabled = readOnly || scaleIdx <= 0;
  byId('btn-text-scale-inc').disabled = readOnly || scaleIdx >= TEXT_SCALES.length - 1;
  const resetScaleBtn = byId('btn-text-scale-reset');
  resetScaleBtn.textContent = `${scale}%`;
  resetScaleBtn.disabled = readOnly || scale === 100;
  resetScaleBtn.classList.toggle('is-custom', scale !== 100);
  resetScaleBtn.title = scale === 100 ? 'Default text size (100%)' : `Text size ${scale}% — tap to reset to 100%`;
  resetScaleBtn.setAttribute('aria-label', scale === 100 ? 'Text size 100%' : `Text size ${scale}%, tap to reset to 100%`);

  const craft = getDesignCraft(state);
  const craftList = byId('settings-craft-list');
  for (const k of DESIGN_CRAFT_KEYS) {
    const cb = craftList?.querySelector(`[data-craft-key="${k}"]`);
    if (!cb) continue;
    cb.checked = craft[k];
    cb.disabled = readOnly;
  }

  const rituals = getRestActivities(state);
  const ritualsCustom = Array.isArray(state.config.restActivities) && state.config.restActivities.length > 0;
  const ritualsAtCap = rituals.length >= MAX_REST_ACTIVITIES;
  byId('settings-rituals-count').textContent = `${rituals.length}/${MAX_REST_ACTIVITIES}${ritualsCustom ? ' · Custom' : ' · Default'}`;
  const ritualsOpen = Boolean(settingsUi.ritualsOpen);
  byId('btn-toggle-settings-rituals').setAttribute('aria-expanded', String(ritualsOpen));
  byId('settings-rituals-caret').textContent = ritualsOpen ? '▾' : '▸';
  byId('settings-rituals-body').hidden = !ritualsOpen;
  if (ritualsOpen) {
    byId('btn-rituals-reset-default').hidden = !ritualsCustom;
    byId('btn-rituals-reset-default').disabled = readOnly;
    byId('btn-rituals-add').disabled = readOnly || ritualsAtCap;
    const ritTitleInp = byId('settings-ritual-add-title');
    const ritDescInp = byId('settings-ritual-add-desc');
    ritTitleInp.disabled = ritualsAtCap;
    ritDescInp.disabled = ritualsAtCap;
    ritTitleInp.readOnly = readOnly;
    ritDescInp.readOnly = readOnly;

    byId('settings-rituals-list').replaceChildren(...rituals.map((r, idx) => {
      const editing = settingsUi.editingRestId === r.id;
      return el('div', { className: 'settings-list-row cue-row between' },
        editing
          ? el('div', { className: 'col gap-xs min-w-0 flex-1' },
              el('input', {
                type: 'text',
                className: 'text-field gm-domain-input',
                value: r.title,
                maxLength: 64,
                dataset: { ritualTitleInput: r.id },
                'aria-label': 'Edit rest ritual title'
              }),
              el('input', {
                type: 'text',
                className: 'text-field gm-domain-input',
                value: r.desc || '',
                maxLength: 160,
                placeholder: 'Optional 1-line cue…',
                dataset: { ritualDescInput: r.id },
                'aria-label': 'Edit rest ritual cue'
              })
            )
          : el('div', { className: 'min-w-0 flex-1 col gap-xs' },
              el('span', { className: 'settings-row-text', title: r.title }, r.title),
              r.desc && el('span', { className: 'muted txt-xs ritual-row-desc' }, r.desc)
            ),
        el('div', { className: 'row gap-xs cue-row-actions' },
          !editing && el('button', {
            type: 'button',
            className: 'btn-ghost btn-xs',
            disabled: readOnly || idx === 0,
            dataset: { ritualMove: r.id, ritualDir: '-1' },
            'aria-label': `Move "${r.title}" up`,
            title: 'Move up'
          }, '↑'),
          !editing && el('button', {
            type: 'button',
            className: 'btn-ghost btn-xs',
            disabled: readOnly || idx === rituals.length - 1,
            dataset: { ritualMove: r.id, ritualDir: '1' },
            'aria-label': `Move "${r.title}" down`,
            title: 'Move down'
          }, '↓'),
          editing
            ? el('button', { type: 'button', className: 'btn-sage btn-xs', disabled: readOnly, dataset: { ritualSave: r.id } }, 'Save')
            : el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { ritualEdit: r.id } }, 'Edit'),
          editing
            ? el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { ritualCancel: r.id } }, 'Cancel')
            : el('button', {
                type: 'button',
                className: 'btn-ghost btn-xs',
                disabled: readOnly || rituals.length <= 1,
                dataset: { ritualDel: r.id },
                'aria-label': `Remove "${r.title}"`,
                title: rituals.length <= 1 ? 'Keep at least 1 rest ritual' : 'Remove ritual'
              }, '×')
        )
      );
    }));
  }

  const rules = getFrictionRules(state);
  const isCustom = Array.isArray(state.config.frictionRules) && state.config.frictionRules.length > 0;
  const cuesAtCap = rules.length >= MAX_FRICTION_RULES;
  byId('settings-cues-count').textContent = `${rules.length}/${MAX_FRICTION_RULES}${isCustom ? ' · Custom' : ' · Default'}`;
  byId('settings-cues-hidden-note').hidden = mods.cues;
  if (!mods.cues) {
    settingsUi.cuesOpen = false;
    settingsUi.editingRuleId = null;
  }
  const cuesOpen = mods.cues && Boolean(settingsUi.cuesOpen);
  const cuesToggleBtn = byId('btn-toggle-settings-cues');
  cuesToggleBtn.disabled = !mods.cues;
  cuesToggleBtn.setAttribute('aria-expanded', String(cuesOpen));
  byId('settings-cues-caret').textContent = cuesOpen ? '▾' : '▸';
  byId('settings-cues-body').hidden = !cuesOpen;
  if (!cuesOpen) return;

  byId('btn-cues-preset-calm').disabled = readOnly;
  byId('btn-cues-preset-direct').disabled = readOnly;
  byId('btn-cues-reset-default').hidden = !isCustom;
  byId('btn-cues-reset-default').disabled = readOnly;
  byId('btn-cues-add').disabled = readOnly || cuesAtCap;
  const cueAddInp = byId('settings-cue-add-input');
  cueAddInp.disabled = cuesAtCap;
  cueAddInp.readOnly = readOnly;

  byId('settings-cues-list').replaceChildren(...rules.map((r, idx) => {
    const editing = settingsUi.editingRuleId === r.id;
    return el('div', { className: 'settings-list-row cue-row between' },
      editing
        ? el('input', {
            type: 'text',
            className: 'text-field gm-domain-input flex-1',
            value: r.text,
            maxLength: 96,
            dataset: { cueInput: r.id },
            'aria-label': 'Edit daily cue text'
          })
        : el('span', { className: 'settings-row-text flex-1', title: r.text }, r.text),
      el('div', { className: 'row gap-xs cue-row-actions' },
        !editing && el('button', {
          type: 'button',
          className: 'btn-ghost btn-xs',
          disabled: readOnly || idx === 0,
          dataset: { cueMove: r.id, cueDir: '-1' },
          'aria-label': `Move "${r.text}" up`,
          title: 'Move up'
        }, '↑'),
        !editing && el('button', {
          type: 'button',
          className: 'btn-ghost btn-xs',
          disabled: readOnly || idx === rules.length - 1,
          dataset: { cueMove: r.id, cueDir: '1' },
          'aria-label': `Move "${r.text}" down`,
          title: 'Move down'
        }, '↓'),
        editing
          ? el('button', { type: 'button', className: 'btn-sage btn-xs', disabled: readOnly, dataset: { cueSave: r.id } }, 'Save')
          : el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { cueEdit: r.id } }, 'Edit'),
        editing
          ? el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { cueCancel: r.id } }, 'Cancel')
          : el('button', {
              type: 'button',
              className: 'btn-ghost btn-xs',
              disabled: readOnly || rules.length <= 1,
              dataset: { cueDel: r.id },
              'aria-label': `Remove "${r.text}"`,
              title: rules.length <= 1 ? 'Keep at least 1 checklist item' : 'Remove item'
            }, '×')
      )
    );
  }));
}

function renderDataModal() {
  const modal = byId('data-modal');
  if (!modal || modal.hidden) return;
  const readOnly = storage.getMode() === 'readonly';
  const st = storage.getStatus();
  const statusEl = byId('data-storage-status');
  const rowEl = byId('data-status-row');
  if (statusEl) statusEl.textContent = st.label;
  if (rowEl) rowEl.classList.toggle('is-warn', Boolean(st.warn));
  byId('data-backup-freshness').textContent = formatBackupFreshness(state.local.lastBackupAt, activeDateKey, state.config.dayCutoffMin);
  const gCnt = state.goals.length;
  const dCnt = Object.keys(state.days || {}).length;
  const nCnt = noteRepo.listKeys().length;
  const cCnt = Object.keys(state.calendar || {}).length;
  const notesHydrated = storage.getMode() !== 'idb' || noteRepo.isIndexHydrated();
  const parts = [`${gCnt} ${gCnt === 1 ? 'goal' : 'goals'}`, `${dCnt}${storage.isAllDaysHydrated() ? '' : '+'} ${dCnt === 1 ? 'day' : 'days'}`, `${nCnt}${notesHydrated ? '' : '+'} ${nCnt === 1 ? 'note' : 'notes'}`];
  if (cCnt > 0) parts.push(`${cCnt} ${cCnt === 1 ? 'event' : 'events'}`);
  byId('data-vault-summary').textContent = parts.join(' · ');

  byId('btn-import').disabled = readOnly;
  const pasteToggle = byId('btn-paste-json');
  const pasteDrawer = byId('data-paste-drawer');
  const pasteOpen = Boolean(dataUi.pasteOpen) && !readOnly;
  pasteToggle.disabled = readOnly;
  pasteToggle.setAttribute('aria-expanded', String(pasteOpen));
  pasteToggle.textContent = pasteOpen ? 'Paste JSON ▴' : 'Paste JSON ▾';
  pasteDrawer.hidden = !pasteOpen;
  byId('btn-paste-backup-apply').disabled = readOnly;
}

function renderManualLogModal() {
  const readOnly = storage.getMode() === 'readonly';
  const targetDate = isValidIsoDate(mlUi.dateKey) ? mlUi.dateKey : activeDateKey;
  byId('manual-log-modal-title').textContent = targetDate === activeDateKey
    ? 'Manual Quick-Log'
    : `Manual Quick-Log · ${formatDateNice(targetDate, true)}`;

  const selectableGoals = [
    ...state.goals.filter((g) => g.status === 'active'),
    ...state.goals.filter((g) => g.status === 'planned' || g.status === 'paused')
  ];
  const chosenGoal = selectableGoals.find((g) => g.id === mlUi.goalId) || getActiveGoal();
  mlUi.goalId = chosenGoal.id;
  const openDomains = getActiveDomains(chosenGoal);
  const chosenDom = openDomains.find((d) => d.id === mlUi.domainId) || openDomains[0];
  mlUi.domainId = chosenDom.id;

  const sel = byId('ml-goal-select');
  sel.disabled = readOnly;
  sel.replaceChildren(...selectableGoals.map((g) =>
    el('option', { value: g.id },
      `${g.name}${g.status === 'active' ? ' (Active)' : (g.status === 'paused' ? ' (Paused)' : ' (Planned)')}`
    )
  ));
  sel.value = chosenGoal.id;

  byId('ml-domain-chips').replaceChildren(...openDomains.map((d) => {
    const active = d.id === chosenDom.id;
    return el('button', {
      type: 'button',
      className: 'chip' + (active ? ' is-active' : ''),
      disabled: readOnly,
      dataset: { mlDomainId: d.id },
      'aria-pressed': String(active)
    }, d.name);
  }));

  byId('ml-dur-presets').replaceChildren(...MANUAL_DUR_PRESETS.map((m) =>
    el('button', {
      type: 'button',
      className: 'preset-btn' + (mlUi.minutes === m ? ' is-active' : ''),
      disabled: readOnly,
      dataset: { mlPresetMin: String(m) }
    }, `${m}m`)
  ));

  const minInp = byId('ml-minutes');
  minInp.readOnly = readOnly;
  if (document.activeElement !== minInp) minInp.value = String(mlUi.minutes);
  byId('ml-intent').readOnly = readOnly;
  byId('ml-time').disabled = readOnly;
  byId('btn-ml-save').disabled = readOnly;

  byId('ml-posture-group').hidden = !getRailModules(state).posture;
  const seated = mlUi.posture === 'seated';
  setActiveTab('ml-posture-seated', seated, 'aria-pressed');
  setActiveTab('ml-posture-standing', !seated, 'aria-pressed');
  byId('ml-posture-seated').disabled = readOnly;
  byId('ml-posture-standing').disabled = readOnly;
  byId('ml-rating-pills').replaceChildren(...buildRatingPills(mlUi.rating, 'mlRating', {}, readOnly));
}

