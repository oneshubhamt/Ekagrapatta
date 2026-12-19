function wireEvents() {
  // Workspace 2-Tab View Switcher (Focus | Insights) & Insights interactions
  onClick('nav-tab-focus', () => setWorkspaceView('focus'));
  onClick('nav-tab-insights', () => setWorkspaceView('insights'));
  onClick('insights-live-pill', () => setWorkspaceView('focus'));

  onClick('ins-range-tabs', (ev) => {
    const btn = ev.target.closest('[data-ins-range]');
    if (!btn || btn.dataset.insRange === viewUi.range) return;
    viewUi.range = btn.dataset.insRange;
    renderInsightsView();
  });
  onClick('ins-dom-scope-active', () => {
    if (viewUi.domainScope === 'active') return;
    viewUi.domainScope = 'active';
    renderInsightsView();
  });
  onClick('ins-dom-scope-all', () => {
    if (viewUi.domainScope === 'all') return;
    viewUi.domainScope = 'all';
    renderInsightsView();
  });
  onClick('ins-domain-bars', (ev) => {
    if (ev.target.closest('[data-ins-switch-all]')) {
      viewUi.domainScope = 'all';
      renderInsightsView();
    }
  });
  onClick('ins-insp-tab-day', () => {
    if (viewUi.inspTab === 'day') return;
    viewUi.inspTab = 'day';
    renderDayInspector(viewUi.selectedHeatKey || activeDateKey);
  });
  onClick('ins-insp-tab-ref', () => {
    if (viewUi.inspTab === 'reflections') return;
    viewUi.inspTab = 'reflections';
    renderDayInspector(viewUi.selectedHeatKey || activeDateKey);
  });
  onClick('ins-inspector-body', (ev) => {
    const jump = ev.target.closest('[data-insp-jump-key]');
    if (!jump) return;
    viewUi.selectedHeatKey = jump.dataset.inspJumpKey;
    viewUi.inspTab = 'day';
    if (lastHeatmapMap.has(viewUi.selectedHeatKey)) updateHeatmapSelection(viewUi.selectedHeatKey);
    else renderDayInspector(viewUi.selectedHeatKey);
  });
  onClick('ins-rhy-hour', () => {
    if (viewUi.rhythmTab === 'hour') return;
    viewUi.rhythmTab = 'hour';
    renderInsightsView();
  });
  onClick('ins-rhy-week', () => {
    if (viewUi.rhythmTab === 'weekday') return;
    viewUi.rhythmTab = 'weekday';
    renderInsightsView();
  });
  const syncBaselineBar = (ev) => {
    const bar = ev.target.closest('[data-base-key]');
    if (!bar) return;
    const d = lastBaselineMap.get(bar.dataset.baseKey);
    if (d) byId('ins-baseline-readout').textContent = formatBaselineDaySummary(d);
  };
  onClick('ins-baseline-wrap', syncBaselineBar);
  byId('ins-baseline-wrap').addEventListener('mouseover', syncBaselineBar);
  byId('ins-baseline-wrap').addEventListener('mouseleave', () => {
    if (defaultBaselineReadout) byId('ins-baseline-readout').textContent = defaultBaselineReadout;
  });
  const syncRhythmBar = (ev) => {
    const hBar = ev.target.closest('[data-tod-idx]');
    if (hBar) {
      const b = lastHourMap.get(hBar.dataset.todIdx);
      if (b) byId('ins-tod-readout').textContent = `${b.span} · ${b.focus} focus, ${b.recovery} recovery (${formatDurationCompact(b.minutes)})${b.avgRating !== null ? ` · avg ${b.avgRating}/5` : ''}`;
      return;
    }
    const wBar = ev.target.closest('[data-wd-key]');
    if (wBar) {
      const w = lastWeekdayMap.get(wBar.dataset.wdKey);
      if (w) byId('ins-tod-readout').textContent = `${w.name} · avg ${formatDurationCompact(w.avgMinutes)} (${w.avgBlocks} blk/d) · floor ${w.configuredFloor} · ${w.days}d logged`;
    }
  };
  onClick('ins-tod-wrap', syncRhythmBar);
  byId('ins-tod-wrap').addEventListener('mouseover', syncRhythmBar);
  byId('ins-tod-wrap').addEventListener('mouseleave', () => {
    if (defaultRhythmReadout) byId('ins-tod-readout').textContent = defaultRhythmReadout;
  });
  onClick('ins-heat-30', () => {
    if (viewUi.heatSpan === 30) return;
    viewUi.heatSpan = 30;
    renderInsightsView();
  });
  onClick('ins-heat-90', () => {
    if (viewUi.heatSpan === 90) return;
    viewUi.heatSpan = 90;
    renderInsightsView();
  });
  onClick('ins-heatmap-wrap', (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (!cell) return;
    viewUi.selectedHeatKey = cell.dataset.heatKey;
    viewUi.inspTab = 'day';
    updateHeatmapSelection(viewUi.selectedHeatKey);
  });
  byId('ins-heatmap-wrap').addEventListener('mouseover', (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (!cell) return;
    const d = lastHeatmapMap.get(cell.dataset.heatKey);
    if (d) byId('ins-heat-readout').textContent = formatHeatDaySummary(d);
  });
  byId('ins-heatmap-wrap').addEventListener('mouseleave', () => {
    const picked = (viewUi.selectedHeatKey && lastHeatmapMap.get(viewUi.selectedHeatKey))
      || lastHeatmapMap.get(activeDateKey);
    if (picked) byId('ins-heat-readout').textContent = formatHeatDaySummary(picked);
  });
  onClick('ins-stale-list', (ev) => {
    const btn = ev.target.closest('[data-ins-focus-domain]');
    if (!btn) return;
    selectDomain(btn.dataset.insFocusDomain);
    setWorkspaceView('focus');
    showToast(`Switched to ${getActiveDomain().name}.`);
  });

  onClick('btn-theme', () => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    storage.mutate(() => { state.theme = next; }, { meta: true });
    renderHeaderControls();
  });

  onClick('btn-grayscale', () => {
    const next = !state.grayscale;
    storage.mutate(() => { state.grayscale = next; }, { meta: true });
    renderHeaderControls();
  });

  onClick('btn-sound', () => {
    const next = !state.chime;
    storage.mutate(() => { state.chime = next; }, { meta: true });
    renderHeaderControls();
    if (next) playChime('rest-done');
  });

  onClick('btn-open-recovery', openRecoveryModal);

  // Lightweight Slide-Over Notes Drawer events
  storage.setNoteCommitListener(() => { renderNotesStatus(); });
  onClick('btn-open-notes', () => {
    if (byId('notes-drawer').hidden) openNotesDrawer();
    else closeModal('notes-drawer');
  });
  onClick('btn-close-notes', () => closeModal('notes-drawer'));
  onClick('notes-drawer', (ev) => {
    if (ev.target === byId('notes-drawer')) closeModal('notes-drawer');
  });
  onClick('tab-notes-scratch', () => {
    if (notesUi.tab === 'scratch') return;
    void storage.flushNotesNow();
    notesUi.tab = 'scratch';
    renderNotesDrawer(true);
    byId('notes-textarea').focus();
  });
  onClick('tab-notes-domain', () => {
    if (notesUi.tab === 'domain') return;
    void storage.flushNotesNow();
    notesUi.tab = 'domain';
    renderNotesDrawer(true);
    byId('notes-textarea').focus();
  });
  byId('notes-domain-select').addEventListener('change', (ev) => {
    void storage.flushNotesNow();
    const pickedId = ev.target.value;
    notesUi.pinnedDomainId = pickedId === getActiveDomain().id ? null : pickedId;
    renderNotesDrawer(true);
  });
  onClick('btn-notes-jump-active', () => {
    void storage.flushNotesNow();
    notesUi.pinnedDomainId = null;
    renderNotesDrawer(true);
    byId('notes-textarea').focus();
  });
  byId('notes-textarea').addEventListener('input', (ev) => {
    const target = getEffectiveNoteTarget();
    storage.saveNote(target.key, ev.target.value, { goalId: target.goal?.id }, false);
    renderNotesStatus();
  });
  onClick('btn-notes-search', () => {
    notesUi.searchOpen = !notesUi.searchOpen;
    if (!notesUi.searchOpen) {
      notesUi.searchQuery = '';
      byId('notes-search-input').value = '';
    }
    renderNotesSearch();
    if (notesUi.searchOpen) byId('notes-search-input').focus();
  });
  byId('notes-search-input').addEventListener('input', (ev) => {
    notesUi.searchQuery = ev.target.value;
    renderNotesSearch();
  });
  byId('notes-search-results').addEventListener('click', (ev) => {
    const hit = ev.target.closest('[data-note-hit-key]');
    if (!hit) return;
    void storage.flushNotesNow();
    const key = hit.dataset.noteHitKey;
    if (key === SCRATCH_KEY) {
      notesUi.tab = 'scratch';
    } else {
      notesUi.tab = 'domain';
      const dId = hit.dataset.noteHitDomain;
      notesUi.pinnedDomainId = dId === getActiveDomain().id ? null : dId;
    }
    notesUi.searchOpen = false;
    notesUi.searchQuery = '';
    byId('notes-search-input').value = '';
    renderNotesDrawer(true);
    byId('notes-textarea').focus();
  });
  onClick('btn-notes-stamp', insertScratchStamp);
  onClick('btn-notes-move', moveScratchToActiveDomain);
  onClick('btn-notes-export-md', exportCurrentNoteMd);
  onClick('btn-notes-export-all-md', exportAllNotesMd);

  // Goal / Track Strip & Manager trigger
  onClick('goal-cards-grid', (ev) => {
    const card = ev.target.closest('[data-goal-id]');
    const nextId = card?.dataset.goalId;
    if (!nextId || nextId === state.activeGoalId) return;
    activateGoal(nextId, true);
  });
  onClick('btn-manage-goals', () => openGoalManager(false));
  onClick('btn-stage-edit-domains', () => openGoalManager(true));

  // Goal / Track & Domain Manager modal events
  onClick('btn-close-goals', () => closeModal('goal-manager-modal'));
  onClick('goal-manager-modal', (ev) => {
    if (ev.target === byId('goal-manager-modal')) closeModal('goal-manager-modal');
  });

  onClick('gm-goal-list', (ev) => {
    const tab = ev.target.closest('[data-gm-goal-id]');
    if (!tab) return;
    gm.creating = false;
    gm.selectedGoalId = tab.dataset.gmGoalId;
    gm.renamingDomainId = null;
    gm.confirmDeleteId = null;
    renderGoalManager(true);
  });

  onClick('btn-gm-new', () => {
    gm.creating = true;
    gm.newKind = 'goal';
    byId('gm-new-name').value = '';
    byId('gm-new-date').value = '';
    byId('gm-new-domain').value = '';
    byId('gm-new-tentative').value = '';
    renderGoalManager();
    byId('gm-new-name').focus();
  });

  onClick('gm-new-kind-goal', () => { gm.newKind = 'goal'; renderGoalManager(); });
  onClick('gm-new-kind-track', () => { gm.newKind = 'track'; renderGoalManager(); });
  onClick('btn-gm-create-cancel', () => { gm.creating = false; renderGoalManager(); });

  onClick('btn-gm-create-save', () => {
    const name = byId('gm-new-name').value.trim().slice(0, 48);
    if (!name) { showToast('Enter a Goal or Track name.'); byId('gm-new-name').focus(); return; }
    const rawDate = byId('gm-new-date').value;
    const targetDate = parseIsoDate(rawDate) ? rawDate : '';
    const firstDomName = byId('gm-new-domain').value.trim().slice(0, 40) || 'Core Focus';
    const tentative = byId('gm-new-tentative').value.trim().slice(0, 40);

    const created = {
      id: makeId(gm.newKind),
      kind: gm.newKind,
      name,
      targetDate,
      tentative,
      status: 'parked',
      domains: [{ id: makeId('dom'), name: firstDomName, defaultPosture: 'seated', archived: false }]
    };
    storage.mutate(() => { state.goals.push(created); }, { meta: false, goals: true, immediate: true });
    gm.creating = false;
    gm.selectedGoalId = created.id;
    renderGoalManager();
    renderGoalStrip();
    showToast(`Created ${gm.newKind === 'track' ? 'Track' : 'Goal'} "${name}" (Parked).`);
  });

  onClick('gm-edit-kind-goal', () => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g) return;
    const goalId = g.id;
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (tgt) tgt.kind = 'goal';
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderGoalStrip();
  });
  onClick('gm-edit-kind-track', () => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g) return;
    const goalId = g.id;
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (tgt) tgt.kind = 'track';
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderGoalStrip();
  });

  onClick('btn-gm-save', () => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g) return;
    const goalId = g.id;
    const name = byId('gm-edit-name').value.trim().slice(0, 48);
    if (!name) { showToast('Name cannot be empty.'); byId('gm-edit-name').focus(); return; }
    const rawDate = byId('gm-edit-date').value;
    const targetDate = parseIsoDate(rawDate) ? rawDate : '';
    const tentative = byId('gm-edit-tentative').value.trim().slice(0, 40);
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (!tgt) return;
      tgt.name = name;
      tgt.targetDate = targetDate;
      tgt.tentative = tentative;
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager();
    renderGoalStrip();
    renderStageChrome();
    renderSessionLog();
    showToast('Saved details.');
  });

  onClick('btn-gm-activate', () => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g) return;
    activateGoal(g.id, false);
    renderGoalManager(false);
    showToast(`"${g.name}" is now your Active Focus.`);
  });

  onClick('btn-gm-archive', () => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g || g.status === 'active') return;
    const goalId = g.id;
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (tgt && tgt.status !== 'active') tgt.status = 'archived';
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderGoalStrip();
    showToast(`Archived "${g.name}".`);
  });

  onClick('btn-gm-restore', () => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g || g.status !== 'archived') return;
    const goalId = g.id;
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (tgt && tgt.status === 'archived') tgt.status = 'parked';
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderGoalStrip();
    showToast(`Restored "${g.name}" to Parked.`);
  });

  onClick('btn-gm-delete', () => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g || g.status !== 'archived' || state.goals.length <= 1) return;
    if (gm.confirmDeleteId !== g.id) {
      gm.confirmDeleteId = g.id;
      renderGoalManager(false);
      showToast('Tap "Confirm Delete" again to permanently remove this archived item.');
      return;
    }
    const goalId = g.id;
    const name = g.name;
    const orphanNoteKeys = g.domains.map((d) => domainNoteKey(d.id));
    gm.confirmDeleteId = null;
    storage.mutate(() => {
      state.goals = state.goals.filter((item) => item.id !== goalId);
    }, { meta: false, goals: true, immediate: true });
    storage.deleteNotes(orphanNoteKeys);
    gm.selectedGoalId = getActiveGoal().id;
    renderGoalManager(true);
    renderGoalStrip();
    renderNotesDrawer();
    showToast(`Deleted "${name}". Historical session logs remain intact.`);
  });

  onClick('btn-gm-add-posture', () => {
    gm.addDomainPosture = gm.addDomainPosture === 'seated' ? 'standing' : 'seated';
    byId('btn-gm-add-posture').textContent = gm.addDomainPosture === 'standing' ? 'Standing' : 'Seated';
  });
  onClick('btn-gm-add-domain', addDomainToSelectedGoal);
  byId('gm-add-domain-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); addDomainToSelectedGoal(); }
  });

  onClick('gm-domain-list', (ev) => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g) return;

    const postBtn = ev.target.closest('[data-gm-toggle-posture]');
    if (postBtn) {
      const domId = postBtn.dataset.gmTogglePosture;
      const dom = g.domains.find((d) => d.id === domId);
      if (!dom) return;
      const goalId = g.id;
      const nextPosture = dom.defaultPosture === 'standing' ? 'seated' : 'standing';
      storage.mutate(() => {
        const tgt = findDomainById(goalId, domId);
        if (!tgt) return;
        tgt.defaultPosture = nextPosture;
        if (goalId === state.activeGoalId && domId === state.activeDomainId) state.posture = nextPosture;
      }, { meta: true, goals: true, immediate: true });
      renderGoalManager(false);
      renderDomainAndIntent();
      renderStageChrome();
      return;
    }

    const startRen = ev.target.closest('[data-gm-start-rename]');
    if (startRen) {
      gm.renamingDomainId = startRen.dataset.gmStartRename;
      renderGoalManager(false);
      byId('gm-domain-list').querySelector(`[data-gm-rename-input="${gm.renamingDomainId}"]`)?.focus();
      return;
    }

    const saveRen = ev.target.closest('[data-gm-save-rename]');
    if (saveRen) {
      saveDomainRename(saveRen.dataset.gmSaveRename);
      return;
    }

    const arcBtn = ev.target.closest('[data-gm-archive-domain]');
    if (arcBtn) {
      if (getActiveDomains(g).length <= 1) return;
      const domId = arcBtn.dataset.gmArchiveDomain;
      const dom = g.domains.find((d) => d.id === domId);
      if (!dom) return;
      const goalId = g.id;
      const domName = dom.name;
      storage.mutate(() => {
        const tgtGoal = findGoalById(goalId);
        const tgtDom = tgtGoal?.domains.find((d) => d.id === domId);
        if (!tgtGoal || !tgtDom || getActiveDomains(tgtGoal).length <= 1) return;
        tgtDom.archived = true;
        syncActiveDomainPosture(tgtGoal);
      }, { meta: true, goals: true, immediate: true });
      renderGoalManager(false);
      renderDomainAndIntent();
      renderStageChrome();
      showToast(`Archived domain "${domName}".`);
    }
  });

  byId('gm-domain-list').addEventListener('keydown', (ev) => {
    const inp = ev.target.closest('[data-gm-rename-input]');
    if (!inp) return;
    if (ev.key === 'Enter') { ev.preventDefault(); saveDomainRename(inp.dataset.gmRenameInput); }
    else if (ev.key === 'Escape') { ev.stopPropagation(); gm.renamingDomainId = null; renderGoalManager(false); }
  });

  onClick('gm-archived-domains', (ev) => {
    const resBtn = ev.target.closest('[data-gm-restore-domain]');
    if (!resBtn) return;
    const g = findGoalById(gm.selectedGoalId);
    const domId = resBtn.dataset.gmRestoreDomain;
    const dom = g?.domains.find((d) => d.id === domId);
    if (!dom) return;
    const goalId = g.id;
    const domName = dom.name;
    storage.mutate(() => {
      const tgtDom = findDomainById(goalId, domId);
      if (tgtDom) tgtDom.archived = false;
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderDomainAndIntent();
    showToast(`Restored domain "${domName}".`);
  });

  // Stage bar & in-situ view switching
  onClick('tab-focus', returnToFocusView);
  onClick('btn-back-to-focus', returnToFocusView);
  onClick('tab-rest', () => {
    if (timer.phase !== 'rest') switchPhase('rest', { rotateRest: true, autoStart: false, statusMsg: 'Screen-free rest ready.' });
  });
  onClick('btn-toggle-intervals', () => {
    timer.intervalsOpen = !timer.intervalsOpen;
    renderDurations();
  });
  onClick('btn-rest-menu', () => {
    if (timer.phase !== 'focus') return;
    timer.restPreviewOpen = true;
    renderStageChrome();
    renderRestView();
    renderClockTick();
  });
  onClick('btn-focus-mode', () => setFocusMode(!viewUi.focusMode));

  // Focus & Rest timer controls
  onClick('btn-start-pause', toggleTimer);
  onClick('btn-rest-start-pause', toggleTimer);
  onClick('btn-reset', resetTimer);
  onClick('btn-rest-reset', resetTimer);

  onClick('btn-nudge-minus', () => stepFocus(-1));
  onClick('btn-nudge-plus', () => stepFocus(1));
  onClick('btn-focus-dec', () => stepFocus(-1));
  onClick('btn-focus-inc', () => stepFocus(1));
  onClick('btn-rest-dec', () => setDurations(state.focusMin, state.restMin - 1));
  onClick('btn-rest-inc', () => setDurations(state.focusMin, state.restMin + 1));
  bindDurationInput('input-focus-min', 1, 180, true);
  bindDurationInput('input-rest-min', 1, 60, false);

  onClick('preset-strip', (ev) => {
    const btn = ev.target.closest('[data-preset-focus]');
    if (btn) setDurations(Number(btn.dataset.presetFocus), Number(btn.dataset.presetRest));
  });
  byId('chk-auto-rest').addEventListener('change', (ev) => {
    const checked = ev.target.checked;
    storage.mutate(() => { state.autoRest = checked; }, { meta: true });
  });

  // Rest activities & optional 1-5 rating
  onClick('rest-rating-pills', (ev) => {
    const btn = ev.target.closest('[data-rest-rating]');
    if (btn) setSessionRating(0, Number(btn.dataset.restRating));
  });
  onClick('btn-rest-takeaway-save', saveRestTakeaway);
  byId('input-rest-takeaway').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveRestTakeaway(); ev.target.blur(); }
  });
  onClick('btn-rest-open-note', () => openNotesDrawer('domain'));
  onClick('btn-shuffle-rest', () => {
    const next = pickNextRestIdx(timer.selectedRestIdx);
    timer.selectedRestIdx = next;
    timer.restDone = false;
    storage.mutate(() => { state.lastRestIdx = next; }, { meta: true });
    renderRestView();
  });
  byId('chk-rest-done').addEventListener('change', (ev) => {
    timer.restDone = ev.target.checked;
    byId('rest-featured-box').classList.toggle('is-done', timer.restDone);
  });
  onClick('rest-options-list', (ev) => {
    const opt = ev.target.closest('[data-rest-idx]');
    if (!opt) return;
    const next = clampInt(opt.dataset.restIdx, 0, REST_ACTIVITIES.length - 1, 0);
    timer.selectedRestIdx = next;
    timer.restDone = false;
    storage.mutate(() => { state.lastRestIdx = next; }, { meta: true });
    renderRestView();
  });

  // Focus Domain, Block Intent & Posture
  onClick('domain-chips', (ev) => {
    const chip = ev.target.closest('[data-domain-id]');
    if (chip) selectDomain(chip.dataset.domainId);
  });

  const intentInp = byId('input-intent');
  intentInp.addEventListener('input', (ev) => {
    const val = ev.target.value.slice(0, 100);
    storage.mutate(() => { state.intentText = val; }, { meta: true });
    if (timer.phase === 'focus' && timer.running && !timer.isRecoverySprint) {
      timer.statusMsg = buildActiveFocusStatus();
      byId('status-line').textContent = timer.statusMsg;
    }
    if (timer.running) writeLiveAnchor();
  });
  intentInp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.target.blur(); });
  byId('input-recovery-intent').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.target.blur(); });

  onClick('btn-posture-pill', () => setPosture(state.posture === 'seated' ? 'standing' : 'seated'));
  onClick('btn-posture-seated', () => setPosture('seated'));
  onClick('btn-posture-standing', () => setPosture('standing'));

  // Floor, Weekday Templates & Guardrails
  onClick('btn-floor-dec', () => adjustFloor(-1));
  onClick('btn-floor-inc', () => adjustFloor(1));
  onClick('btn-toggle-weekday-floors', () => {
    viewUi.weekdayFloorsOpen = !viewUi.weekdayFloorsOpen;
    renderFloorAndStats();
  });
  onClick('btn-reset-weekday-floors', resetWeekdayFloors);
  onClick('weekday-floor-grid', (ev) => {
    const btn = ev.target.closest('[data-wf-day]');
    if (!btn) return;
    stepWeekdayFloor(btn.dataset.wfDay, Number(btn.dataset.wfDelta));
  });

  byId('friction-list').addEventListener('change', (ev) => {
    const cb = ev.target.closest('[data-friction-id]');
    if (!cb) return;
    const key = getActiveDateKey();
    const id = cb.dataset.frictionId;
    const checked = cb.checked;
    storage.mutate(() => { ensureDay(state, key).friction[id] = checked; }, { meta: false, dayKey: key, immediate: true });
    const day = getDayReadOnly(state, key);
    if (checked && FRICTION_RULES.every((r) => Boolean(day.friction[r.id]))) viewUi.frictionExpanded = false;
    renderGuardrails();
  });

  onClick('btn-friction-toggle', () => {
    viewUi.frictionExpanded = !viewUi.frictionExpanded;
    renderGuardrails();
  });

  onClick('btn-toggle-nap', () => {
    const key = getActiveDateKey();
    const next = !getDayReadOnly(state, key).napFree;
    storage.mutate(() => { ensureDay(state, key).napFree = next; }, { meta: false, dayKey: key, immediate: true });
    renderGuardrails();
    renderLedger();
  });

  onClick('btn-toggle-groggy', () => {
    const card = byId('groggy-rescue');
    const hidden = !card.hidden;
    card.hidden = hidden;
    byId('groggy-label').textContent = hidden ? 'Show Rescue' : 'Hide';
    byId('btn-toggle-groggy').setAttribute('aria-expanded', String(!hidden));
  });

  // Today's Session Log: Manual Quick-Log, inline 1-5 rating, 2-tap remove & 1-line Day Review
  onClick('btn-open-manual-log', openManualLogModal);
  onClick('btn-close-manual-log', () => closeModal('manual-log-modal'));
  onClick('btn-ml-cancel', () => closeModal('manual-log-modal'));
  onClick('manual-log-modal', (ev) => { if (ev.target === byId('manual-log-modal')) closeModal('manual-log-modal'); });
  byId('ml-goal-select').addEventListener('change', (ev) => {
    const g = findGoalById(ev.target.value);
    if (!g) return;
    mlUi.goalId = g.id;
    const firstDom = getActiveDomains(g)[0];
    if (firstDom) {
      mlUi.domainId = firstDom.id;
      mlUi.posture = firstDom.defaultPosture;
    }
    renderManualLogModal();
  });
  onClick('ml-domain-chips', (ev) => {
    const chip = ev.target.closest('[data-ml-domain-id]');
    if (!chip) return;
    const dom = findDomainById(mlUi.goalId, chip.dataset.mlDomainId);
    if (!dom) return;
    mlUi.domainId = dom.id;
    mlUi.posture = dom.defaultPosture;
    renderManualLogModal();
  });
  onClick('ml-dur-presets', (ev) => {
    const btn = ev.target.closest('[data-ml-preset-min]');
    if (!btn) return;
    mlUi.minutes = clampInt(btn.dataset.mlPresetMin, 1, 180, 25);
    byId('ml-minutes').value = String(mlUi.minutes);
    renderManualLogModal();
  });
  byId('ml-minutes').addEventListener('input', (ev) => {
    const n = Number(ev.target.value);
    if (Number.isInteger(n) && n >= 1 && n <= 180) {
      mlUi.minutes = n;
      renderManualLogModal();
    }
  });
  onClick('ml-posture-seated', () => { mlUi.posture = 'seated'; renderManualLogModal(); });
  onClick('ml-posture-standing', () => { mlUi.posture = 'standing'; renderManualLogModal(); });
  onClick('ml-rating-pills', (ev) => {
    const btn = ev.target.closest('[data-ml-rating]');
    if (!btn) return;
    const n = clampInt(btn.dataset.mlRating, 1, 5, 0);
    if (n >= 1 && n <= 5) {
      mlUi.rating = mlUi.rating === n ? null : n;
      renderManualLogModal();
    }
  });
  onClick('btn-ml-save', saveManualLog);
  byId('ml-minutes').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  });
  byId('ml-intent').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveManualLog(); }
  });

  onClick('session-log-list', (ev) => {
    const pickBtn = ev.target.closest('[data-pick-session-rating]');
    if (pickBtn) {
      const idx = Number(pickBtn.dataset.sessionIdx);
      const val = Number(pickBtn.dataset.pickSessionRating);
      if (Number.isInteger(idx) && idx >= 0) setSessionRating(idx, val);
      return;
    }
    const rateBtn = ev.target.closest('[data-rate-session-key]');
    if (rateBtn) {
      const k = rateBtn.dataset.rateSessionKey;
      viewUi.confirmDeleteSessionKey = null;
      viewUi.ratingSessionKey = viewUi.ratingSessionKey === k ? null : k;
      renderSessionLog();
      return;
    }
    const delBtn = ev.target.closest('[data-del-session-idx]');
    if (!delBtn) return;
    const idx = Number(delBtn.dataset.delSessionIdx);
    if (Number.isInteger(idx) && idx >= 0) handleSessionDeleteClick(idx, delBtn.dataset.delSessionKey || '');
  });

  const dayRevInp = byId('input-day-review');
  let reviewDateKey = null;
  const saveDayReview = (immediate) => {
    const key = reviewDateKey || getActiveDateKey();
    const val = dayRevInp.value.trim().slice(0, 200);
    if ((state.days[key]?.review || '') === val) return;
    storage.mutate(() => { ensureDay(state, key).review = val; }, { meta: false, dayKey: key, immediate });
    byId('day-review-status').textContent = val ? 'Saved' : '';
  };
  dayRevInp.addEventListener('focus', () => { reviewDateKey = getActiveDateKey(); });
  dayRevInp.addEventListener('input', () => saveDayReview(false));
  dayRevInp.addEventListener('blur', () => { saveDayReview(true); reviewDateKey = null; });
  dayRevInp.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveDayReview(true); ev.target.blur(); }
  });

  // Recovery modal, CSV & JSON Backup (File + Clipboard)
  onClick('btn-close-recovery', () => closeModal('recovery-modal'));
  onClick('recovery-modal', (ev) => { if (ev.target === byId('recovery-modal')) closeModal('recovery-modal'); });
  onClick('btn-launch-10m', () => launchRecoverySprint(10));
  onClick('btn-launch-15m', () => launchRecoverySprint(15));
  onClick('btn-export-csv', exportCsv);
  onClick('btn-copy-json', () => { void copyBackupJson(); });
  onClick('btn-paste-json', openPasteBackupModal);
  onClick('btn-close-paste-backup', () => closeModal('paste-backup-modal'));
  onClick('btn-paste-backup-cancel', () => closeModal('paste-backup-modal'));
  onClick('paste-backup-modal', (ev) => { if (ev.target === byId('paste-backup-modal')) closeModal('paste-backup-modal'); });
  onClick('btn-paste-backup-apply', () => { applyBackupJsonText(byId('input-paste-backup').value); });
  onClick('btn-export', exportBackup);
  onClick('btn-import', () => byId('input-import-file').click());
  byId('input-import-file').addEventListener('change', (ev) => { importBackup(ev.target.files[0]); ev.target.value = ''; });

  // Global shortcuts, Shared Modal Tab Focus Trap & Lifecycle Sync
  document.addEventListener('keydown', (ev) => {
    const openModalEl = getOpenModal();
    if (openModalEl && ev.key === 'Tab') {
      const nodes = getVisibleFocusables(openModalEl);
      if (nodes.length === 0) {
        ev.preventDefault();
        return;
      }
      const [first, last] = [nodes[0], nodes[nodes.length - 1]];
      if (!openModalEl.contains(document.activeElement)) {
        ev.preventDefault();
        (ev.shiftKey ? last : first).focus();
      } else if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
      return;
    }

    if (ev.key === 'Escape') {
      if (openModalEl && openModalEl.id === 'notes-drawer' && notesUi.searchOpen) {
        notesUi.searchOpen = false; notesUi.searchQuery = ''; byId('notes-search-input').value = ''; renderNotesSearch(); byId('notes-textarea').focus();
      } else if (openModalEl) closeModal(openModalEl.id);
      else if (viewUi.activeView === 'insights') setWorkspaceView('focus');
      else if (timer.restPreviewOpen) returnToFocusView();
      else if (timer.intervalsOpen) { timer.intervalsOpen = false; renderDurations(); }
      else if (viewUi.weekdayFloorsOpen) { viewUi.weekdayFloorsOpen = false; renderFloorAndStats(); }
      else if (viewUi.focusMode) setFocusMode(false);
      return;
    }

    const tag = ev.target?.tagName || '';
    if (ev.ctrlKey || ev.metaKey || ev.altKey || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || openModalEl) return;
    if (ev.key === 'n' || ev.key === 'N') {
      ev.preventDefault();
      openNotesDrawer();
      return;
    }
    if (viewUi.activeView !== 'focus') return;
    if (ev.code === 'Space') {
      if (tag === 'BUTTON' || tag === 'A') return;
      ev.preventDefault();
      toggleTimer();
    } else if (ev.key === 'f' || ev.key === 'F') {
      ev.preventDefault();
      setFocusMode(!viewUi.focusMode);
    } else if (ev.key === 'r' || ev.key === 'R') {
      if (isTimerIdle() && !timer.isRecoverySprint) return;
      ev.preventDefault();
      resetTimer();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopCalendarGuard();
      releaseWakeLock();
      if (timer.running) writeLiveAnchor();
      storage.flushEmergencySync();
    } else {
      startCalendarGuard();
      checkMidnightRollover();
      tickTimer();
      if (timer.running) void acquireWakeLock();
    }
  });

  window.addEventListener('pagehide', () => {
    releaseWakeLock();
    if (timer.running) writeLiveAnchor();
    storage.flushEmergencySync();
  });
}
