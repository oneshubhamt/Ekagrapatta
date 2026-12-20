/* =========================================================================
 * 8. DELEGATED EVENT WIRING (DOMAIN-SCOPED BINDERS)
 * ========================================================================= */
function wireInsightsEvents() {
  // Workspace 2-Tab View Switcher (Focus | Insights) & Insights interactions
  onClick('nav-tab-focus', () => setWorkspaceView('focus'));
  onClick('nav-tab-insights', () => setWorkspaceView('insights'));
  onClick('insights-live-pill', () => setWorkspaceView('focus'));

  onClick('ins-range-tabs', (ev) => {
    const btn = ev.target.closest('[data-ins-range]');
    if (!btn || btn.dataset.insRange === viewUi.range) return;
    viewUi.range = btn.dataset.insRange;
    viewUi.pinnedRhythmKey = null;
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
    viewUi.pinnedRhythmKey = null;
    renderInsightsView();
  });
  onClick('ins-rhy-week', () => {
    if (viewUi.rhythmTab === 'weekday') return;
    viewUi.rhythmTab = 'weekday';
    viewUi.pinnedRhythmKey = null;
    renderInsightsView();
  });
  const wireLinearChart = ({ wrapId, readoutId, selector, resolveHit, resolveDefault, onPin }) => {
    const wrap = byId(wrapId);
    const syncBar = (ev, pin = false) => {
      const res = resolveHit(ev.target);
      if (!res) return;
      if (pin) onPin(res.key);
      byId(readoutId).textContent = res.text;
    };
    const restoreReadout = (ev) => {
      if (ev?.type === 'focusout' && ev.relatedTarget && wrap.contains(ev.relatedTarget)) return;
      const txt = resolveDefault();
      if (txt) byId(readoutId).textContent = txt;
    };
    wrap.addEventListener('click', (ev) => {
      const bar = ev.target.closest(selector);
      if (!bar) return;
      const bars = Array.from(wrap.querySelectorAll(selector));
      setRovingFocus(bars, bars.indexOf(bar), false);
      syncBar(ev, true);
    });
    wrap.addEventListener('mouseover', (ev) => syncBar(ev, false));
    wrap.addEventListener('focusin', (ev) => syncBar(ev, false));
    wrap.addEventListener('mouseleave', restoreReadout);
    wrap.addEventListener('focusout', restoreReadout);
    wrap.addEventListener('keydown', (ev) => {
      const item = ev.target.closest(selector);
      if (!item) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        syncBar(ev, true);
        return;
      }
      const items = Array.from(wrap.querySelectorAll(selector));
      const idx = items.indexOf(item);
      if (idx < 0) return;
      let nextIdx = null;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') nextIdx = idx - 1;
      else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') nextIdx = idx + 1;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = items.length - 1;
      if (nextIdx !== null) {
        ev.preventDefault();
        setRovingFocus(items, nextIdx, true);
      }
    });
  };

  const formatBaseReadout = (key) => {
    const d = lastBaselineMap.get(key);
    return d ? formatBaselineDaySummary(d) : null;
  };
  wireLinearChart({
    wrapId: 'ins-baseline-wrap',
    readoutId: 'ins-baseline-readout',
    selector: '[data-base-key]',
    resolveHit: (target) => {
      const bar = target.closest('[data-base-key]');
      if (!bar) return null;
      const text = formatBaseReadout(bar.dataset.baseKey);
      return text ? { key: bar.dataset.baseKey, text } : null;
    },
    resolveDefault: () => (viewUi.pinnedBaseKey && formatBaseReadout(viewUi.pinnedBaseKey)) || defaultBaselineReadout,
    onPin: (key) => { viewUi.pinnedBaseKey = key; }
  });

  wireLinearChart({
    wrapId: 'ins-tod-wrap',
    readoutId: 'ins-tod-readout',
    selector: '[data-tod-idx], [data-wd-key]',
    resolveHit: (target) => {
      const hBar = target.closest('[data-tod-idx]');
      if (hBar) {
        const b = lastHourMap.get(hBar.dataset.todIdx);
        return b ? { key: hBar.dataset.todIdx, text: formatHourBucketReadout(b) } : null;
      }
      const wBar = target.closest('[data-wd-key]');
      if (wBar) {
        const w = lastWeekdayMap.get(wBar.dataset.wdKey);
        return w ? { key: wBar.dataset.wdKey, text: formatWeekdayReadout(w) } : null;
      }
      return null;
    },
    resolveDefault: () => {
      if (viewUi.pinnedRhythmKey) {
        const b = lastHourMap.get(viewUi.pinnedRhythmKey);
        const w = lastWeekdayMap.get(viewUi.pinnedRhythmKey);
        if (viewUi.rhythmTab === 'hour' && b) return formatHourBucketReadout(b);
        if (viewUi.rhythmTab === 'weekday' && w) return formatWeekdayReadout(w);
      }
      return defaultRhythmReadout;
    },
    onPin: (key) => { viewUi.pinnedRhythmKey = key; }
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
  const selectHeatCell = (cell) => {
    viewUi.selectedHeatKey = cell.dataset.heatKey;
    viewUi.inspTab = 'day';
    updateHeatmapSelection(viewUi.selectedHeatKey);
  };
  const restoreHeatReadout = (ev) => {
    if (ev?.type === 'focusout' && ev.relatedTarget && byId('ins-heatmap-wrap').contains(ev.relatedTarget)) return;
    const picked = (viewUi.selectedHeatKey && lastHeatmapMap.get(viewUi.selectedHeatKey))
      || lastHeatmapMap.get(activeDateKey);
    if (picked) byId('ins-heat-readout').textContent = formatHeatDaySummary(picked);
  };
  onClick('ins-heatmap-wrap', (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (cell) selectHeatCell(cell);
  });
  byId('ins-heatmap-wrap').addEventListener('keydown', (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (!cell) return;
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      selectHeatCell(cell);
      return;
    }
    const cells = Array.from(byId('ins-heatmap-wrap').querySelectorAll('[data-heat-key]'));
    const idx = cells.indexOf(cell);
    if (idx < 0) return;
    let nextIdx = null;
    if (ev.key === 'ArrowUp') nextIdx = idx - 1;
    else if (ev.key === 'ArrowDown') nextIdx = idx + 1;
    else if (ev.key === 'ArrowLeft') nextIdx = idx - 7;
    else if (ev.key === 'ArrowRight') nextIdx = idx + 7;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = cells.length - 1;
    if (nextIdx !== null) {
      ev.preventDefault();
      setRovingFocus(cells, nextIdx, true);
    }
  });
  const previewHeatCell = (ev) => {
    const cell = ev.target.closest('[data-heat-key]');
    if (!cell) return;
    const d = lastHeatmapMap.get(cell.dataset.heatKey);
    if (d) byId('ins-heat-readout').textContent = formatHeatDaySummary(d);
  };
  byId('ins-heatmap-wrap').addEventListener('mouseover', previewHeatCell);
  byId('ins-heatmap-wrap').addEventListener('focusin', previewHeatCell);
  byId('ins-heatmap-wrap').addEventListener('mouseleave', restoreHeatReadout);
  byId('ins-heatmap-wrap').addEventListener('focusout', restoreHeatReadout);
  onClick('ins-stale-list', (ev) => {
    const btn = ev.target.closest('[data-ins-focus-domain]');
    if (!btn) return;
    selectDomain(btn.dataset.insFocusDomain);
    setWorkspaceView('focus');
    showToast(`Switched to ${getActiveDomain().name}.`);
  });

}

function wireHeaderAndModalEvents() {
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
    const saved = storage.mutate(() => { state.chime = next; }, { meta: true });
    renderHeaderControls();
    if (saved && next) playChime('rest-done');
  });

  // Shared backdrop-click close across all modals & drawers
  MODAL_IDS.forEach((modalId) => {
    onClick(modalId, (ev) => {
      if (ev.target === byId(modalId)) closeModal(modalId);
    });
  });

}

function wireSyncAndNotesEvents() {
  // Cross-tab BroadcastChannel sync + concurrent-timer protection + Notes Drawer events
  storage.setReadOnlyListener(() => {
    showToast('Storage is read-only — changes cannot be saved in an older app version.');
  });
  storage.setRemoteSyncListener(() => {
    remoteSyncPending = true;
    void maybeApplyRemoteSync();
  });
  storage.setTimerActiveProvider(() => timer.running);
  storage.setRemoteTimerListener((msg) => {
    if (!timer.running) return;
    const phaseLabel = msg?.phase === 'rest' ? 'Rest' : 'Focus';
    pauseTimer({ keepLiveTimer: true, statusMsg: `Paused here — ${phaseLabel} timer started in another tab.` });
    showToast(`Timer paused here (${phaseLabel} running in another tab).`);
  });
  document.addEventListener('focusout', () => {
    if (!remoteSyncPending) return;
    setTimeout(() => { if (remoteSyncPending) void maybeApplyRemoteSync(); }, 0);
  });
  storage.setNoteCommitListener(() => { renderNotesStatus(); });
  onClick('btn-open-notes', () => {
    if (byId('notes-drawer').hidden) openNotesDrawer();
    else closeModal('notes-drawer');
  });
  onClick('btn-close-notes', () => closeModal('notes-drawer'));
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
      const dId = hit.dataset.noteHitDomain;
      if (!findDomainContext(dId)) {
        showToast('That domain was removed — note is kept for export only.');
        return;
      }
      notesUi.tab = 'domain';
      notesUi.pinnedDomainId = dId === getActiveDomain().id ? null : dId;
    }
    resetNotesSearch();
    renderNotesDrawer(true);
    byId('notes-textarea').focus();
  });
  onClick('btn-notes-stamp', insertScratchStamp);
  onClick('btn-notes-move', moveScratchToActiveDomain);
  onClick('btn-notes-export-md', exportCurrentNoteMd);
  onClick('btn-notes-export-all-md', exportAllNotesMd);

}

function wireGoalManagerEvents() {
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
    if (state.goals.length >= MAX_GOALS) { showToast(`Limit of ${MAX_GOALS} Goals/Tracks reached.`); return; }
    gm.creating = true;
    gm.newKind = 'goal';
    gm.confirmDeleteId = null;
    gm.renamingDomainId = null;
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
    if (!ensureWritable()) return;
    if (state.goals.length >= MAX_GOALS) { showToast(`Limit of ${MAX_GOALS} Goals/Tracks reached.`); return; }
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

  const setSelectedGoalKind = (kind) => {
    const g = findGoalById(gm.selectedGoalId);
    if (!g) return;
    const goalId = g.id;
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (tgt) tgt.kind = kind;
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderGoalStrip();
    renderStageChrome();
    renderSessionLog();
  };
  onClick('gm-edit-kind-goal', () => setSelectedGoalKind('goal'));
  onClick('gm-edit-kind-track', () => setSelectedGoalKind('track'));

  onClick('btn-gm-save', () => {
    if (!ensureWritable()) return;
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
    if (!ensureWritable()) return;
    const g = findGoalById(gm.selectedGoalId);
    if (!g) return;
    activateGoal(g.id, false);
    renderGoalManager(false);
    showToast(`"${g.name}" is now your Active Focus.`);
  });

  onClick('btn-gm-archive', () => {
    if (!ensureWritable()) return;
    const g = findGoalById(gm.selectedGoalId);
    if (!g || g.status === 'active') return;
    const goalId = g.id;
    gm.confirmDeleteId = null;
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (tgt && tgt.status !== 'active') tgt.status = 'archived';
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderGoalStrip();
    showToast(`Archived "${g.name}".`);
  });

  onClick('btn-gm-restore', () => {
    if (!ensureWritable()) return;
    const g = findGoalById(gm.selectedGoalId);
    if (!g || g.status !== 'archived') return;
    const goalId = g.id;
    gm.confirmDeleteId = null;
    storage.mutate(() => {
      const tgt = findGoalById(goalId);
      if (tgt && tgt.status === 'archived') tgt.status = 'parked';
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderGoalStrip();
    showToast(`Restored "${g.name}" to Parked.`);
  });

  onClick('btn-gm-delete', () => {
    if (!ensureWritable()) return;
    const g = findGoalById(gm.selectedGoalId);
    if (!g || g.status !== 'archived' || state.goals.length <= 1) return;
    if (gm.confirmDeleteId !== g.id) {
      gm.confirmDeleteId = g.id;
      const noteCnt = g.domains.filter((d) => state.notes[domainNoteKey(d.id)]?.body?.trim()).length;
      renderGoalManager(false);
      showToast(noteCnt > 0
        ? `Tap "Confirm Delete" again to permanently remove this item and its ${noteCnt} domain ${noteCnt === 1 ? 'note' : 'notes'}.`
        : 'Tap "Confirm Delete" again to permanently remove this archived item.');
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
      const dom = findDomainById(g.id, domId);
      if (!dom) return;
      const goalId = g.id;
      const nextPosture = dom.defaultPosture === 'standing' ? 'seated' : 'standing';
      storage.mutate(() => {
        const tgt = findDomainById(goalId, domId);
        if (!tgt) return;
        tgt.defaultPosture = nextPosture;
        if (goalId === state.activeGoalId && domId === state.activeDomainId) state.posture = nextPosture;
      }, { meta: true, goals: true, immediate: true });
      if (timer.running && goalId === state.activeGoalId && domId === state.activeDomainId) writeLiveTimer();
      renderGoalManager(false);
      renderDomainAndIntent();
      renderStageChrome();
      renderGuardrails();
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
      if (!ensureWritable() || getActiveDomains(g).length <= 1) return;
      const domId = arcBtn.dataset.gmArchiveDomain;
      const dom = findDomainById(g.id, domId);
      if (!dom) return;
      const goalId = g.id;
      const domName = dom.name;
      const wasActiveDom = goalId === state.activeGoalId && domId === state.activeDomainId;
      storage.mutate(() => {
        const tgtGoal = findGoalById(goalId);
        const tgtDom = findDomainById(goalId, domId);
        if (!tgtGoal || !tgtDom || getActiveDomains(tgtGoal).length <= 1) return;
        tgtDom.archived = true;
        syncActiveDomainPosture(tgtGoal);
      }, { meta: true, goals: true, immediate: true });
      if (wasActiveDom && timer.phase === 'focus' && timer.running) {
        timer.statusMsg = buildActiveFocusStatus();
        writeLiveTimer();
      }
      renderGoalManager(false);
      renderDomainAndIntent();
      renderStageChrome();
      renderRestView();
      renderNotesDrawer();
      renderInsightsView();
      showToast(`Archived domain "${domName}".`);
    }
  });

  byId('gm-domain-list').addEventListener('keydown', (ev) => {
    const inp = ev.target.closest('[data-gm-rename-input]');
    if (!inp) return;
    if (ev.key === 'Enter') { ev.preventDefault(); saveDomainRename(inp.dataset.gmRenameInput); }
    else if (ev.key === 'Escape') {
      ev.stopPropagation();
      const domId = inp.dataset.gmRenameInput;
      gm.renamingDomainId = null;
      renderGoalManager(false);
      focusDomainRenameBtn(domId);
    }
  });

  onClick('gm-archived-domains', (ev) => {
    const resBtn = ev.target.closest('[data-gm-restore-domain]');
    if (!resBtn || !ensureWritable()) return;
    const g = findGoalById(gm.selectedGoalId);
    const domId = resBtn.dataset.gmRestoreDomain;
    const dom = g ? findDomainById(g.id, domId) : null;
    if (!dom) return;
    const goalId = g.id;
    const domName = dom.name;
    storage.mutate(() => {
      const tgtDom = findDomainById(goalId, domId);
      if (tgtDom) tgtDom.archived = false;
    }, { meta: false, goals: true, immediate: true });
    renderGoalManager(false);
    renderDomainAndIntent();
    renderNotesDrawer();
    renderInsightsView();
    showToast(`Restored domain "${domName}".`);
  });

}

function bindDurationInput(id, min, max, isFocus) {
  const inp = byId(id);
  const apply = (val) => isFocus ? setDurations(val, state.restMin) : setDurations(state.focusMin, val);
  inp.addEventListener('input', (ev) => {
    const n = Number(ev.target.value);
    if (Number.isInteger(n) && n >= min && n <= max) apply(n);
  });
  inp.addEventListener('change', (ev) => {
    const raw = ev.target.value.trim();
    apply(raw === '' ? NaN : raw);
  });
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.target.blur(); });
}

function wireStageAndTimerEvents() {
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
  onClick('btn-rest-menu', openRestMenuModal);
  onClick('btn-close-rest-menu', () => closeModal('rest-menu-modal'));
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
  const selectRestActivity = (next) => {
    timer.selectedRestIdx = next;
    timer.restDone = false;
    storage.mutate(() => { state.lastRestIdx = next; }, { meta: true });
    renderRestView();
  };
  onClick('btn-shuffle-rest', () => selectRestActivity(pickNextRestIdx(timer.selectedRestIdx)));
  onClick('btn-rest-menu-shuffle', () => selectRestActivity(pickNextRestIdx(timer.selectedRestIdx)));
  byId('chk-rest-done').addEventListener('change', (ev) => {
    timer.restDone = ev.target.checked;
    byId('rest-featured-box').classList.toggle('is-done', timer.restDone);
  });
  onClick('rest-options-list', (ev) => {
    const opt = ev.target.closest('[data-rest-idx]');
    if (opt) selectRestActivity(clampInt(opt.dataset.restIdx, 0, REST_ACTIVITIES.length - 1, 0));
  });
  onClick('rest-menu-options-list', (ev) => {
    const opt = ev.target.closest('[data-rest-idx]');
    if (!opt) return;
    const nextIdx = clampInt(opt.dataset.restIdx, 0, REST_ACTIVITIES.length - 1, 0);
    selectRestActivity(nextIdx);
    closeModal('rest-menu-modal');
    const { restTitle } = getRestCopyHelpers();
    showToast(`Next rest set: ${restTitle(REST_ACTIVITIES[nextIdx] || REST_ACTIVITIES[0])}.`);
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
    if (timer.running) writeLiveTimer();
  });
  intentInp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.target.blur(); });
  byId('input-recovery-intent').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.target.blur(); });

  onClick('btn-posture-pill', () => setPosture(state.posture === 'seated' ? 'standing' : 'seated'));
}

function wireGuardrailsAndLogEvents() {
  // Unified Right Panel (Restart, Collapse/Expand, Posture, Checklist, Sleep) & Floor
  onClick('btn-open-recovery', openRecoveryModal);
  onClick('btn-rail-toggle', toggleRailExpanded);
  onClick('btn-posture-seated', () => setPosture('seated'));
  onClick('btn-posture-standing', () => setPosture('standing'));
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
    if (checked && getFrictionRules(state).every((r) => Boolean(day.friction[r.id]))) viewUi.frictionExpanded = false;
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
    byId('groggy-label').textContent = hidden ? getVoiceCopy(state.voice).drowsyShow : 'Hide';
    byId('btn-toggle-groggy').setAttribute('aria-expanded', String(!hidden));
  });

  // Today's Session Log: Manual Quick-Log, inline 1-5 rating, 2-tap remove & 1-line Day Review
  onClick('btn-open-manual-log', openManualLogModal);
  onClick('btn-close-manual-log', () => closeModal('manual-log-modal'));
  onClick('btn-ml-cancel', () => closeModal('manual-log-modal'));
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
  let reviewDirty = false;
  storage.setStateCommitListener(() => {
    if (!reviewDirty) return;
    reviewDirty = false;
    const val = dayRevInp.value.trim().slice(0, 200);
    byId('day-review-status').textContent = val ? 'Saved' : '';
  });
  const saveDayReview = (immediate) => {
    if (storage.getMode() === 'readonly') return;
    const key = reviewDateKey || getActiveDateKey();
    const val = dayRevInp.value.trim().slice(0, 200);
    const prev = state.days[key]?.review || '';
    if (prev === val && !(immediate && reviewDirty)) return;
    reviewDirty = !immediate;
    storage.mutate(() => { ensureDay(state, key).review = val; }, { meta: false, dayKey: key, immediate });
    byId('day-review-status').textContent = val ? (immediate ? 'Saved' : 'Saving…') : '';
  };
  dayRevInp.addEventListener('focus', () => { reviewDateKey = getActiveDateKey(); });
  dayRevInp.addEventListener('input', () => saveDayReview(false));
  dayRevInp.addEventListener('blur', () => { saveDayReview(true); reviewDateKey = null; reviewDirty = false; });
  dayRevInp.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); saveDayReview(true); ev.target.blur(); }
  });

}

function wireSettingsAndBackupEvents() {
  // Settings & Guide modal
  onClick('btn-open-settings', () => openSettingsModal('prefs'));
  onClick('btn-open-guide', () => openSettingsModal('guide'));
  onClick('btn-close-settings', () => closeModal('settings-modal'));
  onClick('tab-settings-prefs', () => { settingsUi.tab = 'prefs'; settingsUi.editingRuleId = null; renderSettingsModal(); });
  onClick('tab-settings-guide', () => { settingsUi.tab = 'guide'; settingsUi.editingRuleId = null; renderSettingsModal(); });
  onClick('btn-voice-calm', () => setAppVoice('calm'));
  onClick('btn-voice-direct', () => setAppVoice('direct'));
  onClick('btn-rail-auto', () => setRailState('auto'));
  onClick('btn-rail-open', () => setRailState('open'));
  onClick('btn-rail-collapsed', () => setRailState('collapsed'));
  byId('chk-mod-posture').addEventListener('change', (ev) => setRailModule('posture', ev.target.checked));
  byId('chk-mod-cues').addEventListener('change', (ev) => setRailModule('cues', ev.target.checked));
  byId('chk-mod-sleep').addEventListener('change', (ev) => setRailModule('sleep', ev.target.checked));
  onClick('btn-cues-preset-calm', () => applyFrictionPreset('calm'));
  onClick('btn-cues-preset-direct', () => applyFrictionPreset('direct'));
  onClick('btn-cues-reset-default', () => applyFrictionPreset('default'));
  onClick('btn-settings-import-file', () => triggerBackupImportFile(true));
  onClick('btn-settings-paste-json', () => openPasteBackupModal(true));

  const focusCueEditBtn = (id) => {
    byId('settings-cues-list').querySelector(`[data-cue-edit="${id}"]`)?.focus();
  };

  const addCueItem = () => {
    const inp = byId('settings-cue-add-input');
    const text = inp.value.trim().slice(0, 96);
    if (!text) { showToast('Enter a checklist cue first.'); inp.focus(); return; }
    if (getFrictionRules(state).length >= MAX_FRICTION_RULES) { showToast(`Limit of ${MAX_FRICTION_RULES} cues reached.`); return; }
    if (mutateFrictionRules((list) => [...list, { id: makeId('cue'), text }], 'Added checklist item.')) inp.value = '';
  };
  onClick('btn-cues-add', addCueItem);
  byId('settings-cue-add-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); addCueItem(); }
  });

  const saveCueEdit = (id) => {
    const inp = byId('settings-cues-list').querySelector(`[data-cue-input="${id}"]`);
    const nextText = inp ? inp.value.trim().slice(0, 96) : '';
    settingsUi.editingRuleId = null;
    if (!nextText) {
      renderSettingsModal();
      focusCueEditBtn(id);
      showToast('Checklist text cannot be empty.');
      return;
    }
    if (!mutateFrictionRules((list) => list.map((r) => (r.id === id ? { ...r, text: nextText } : r)), 'Updated checklist item.')) {
      renderSettingsModal();
    }
    focusCueEditBtn(id);
  };

  byId('settings-cues-list').addEventListener('click', (ev) => {
    const editBtn = ev.target.closest('[data-cue-edit]');
    if (editBtn) {
      settingsUi.editingRuleId = editBtn.dataset.cueEdit;
      renderSettingsModal();
      const inp = byId('settings-cues-list').querySelector(`[data-cue-input="${settingsUi.editingRuleId}"]`);
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    const saveBtn = ev.target.closest('[data-cue-save]');
    if (saveBtn) { saveCueEdit(saveBtn.dataset.cueSave); return; }

    const moveBtn = ev.target.closest('[data-cue-move]');
    if (moveBtn) {
      const id = moveBtn.dataset.cueMove;
      const dir = Number(moveBtn.dataset.cueDir);
      const moved = mutateFrictionRules((list) => {
        const i = list.findIndex((r) => r.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return list;
        const copy = list.slice();
        [copy[i], copy[j]] = [copy[j], copy[i]];
        return copy;
      });
      if (moved) {
        const listEl = byId('settings-cues-list');
        const sameBtn = listEl.querySelector(`[data-cue-move="${id}"][data-cue-dir="${dir}"]`);
        const oppBtn = listEl.querySelector(`[data-cue-move="${id}"][data-cue-dir="${-dir}"]`);
        const tgt = (sameBtn && !sameBtn.disabled) ? sameBtn : ((oppBtn && !oppBtn.disabled) ? oppBtn : null);
        if (tgt) tgt.focus();
        else focusCueEditBtn(id);
      }
      return;
    }

    const delBtn = ev.target.closest('[data-cue-del]');
    if (delBtn) {
      const id = delBtn.dataset.cueDel;
      const prevRules = getFrictionRules(state);
      const delIdx = prevRules.findIndex((r) => r.id === id);
      if (deleteFrictionRule(id)) {
        const nextRules = getFrictionRules(state);
        const nextRow = nextRules[Math.min(Math.max(0, delIdx), nextRules.length - 1)];
        if (nextRow) focusCueEditBtn(nextRow.id);
        else byId('settings-cue-add-input').focus();
      }
    }
  });
  byId('settings-cues-list').addEventListener('keydown', (ev) => {
    const inp = ev.target.closest('[data-cue-input]');
    if (!inp) return;
    if (ev.key === 'Enter') { ev.preventDefault(); saveCueEdit(inp.dataset.cueInput); }
    else if (ev.key === 'Escape') {
      ev.stopPropagation();
      const id = inp.dataset.cueInput;
      settingsUi.editingRuleId = null;
      renderSettingsModal();
      focusCueEditBtn(id);
    }
  });

  // Recovery modal, CSV & JSON Backup (File + Clipboard)
  onClick('btn-close-recovery', () => closeModal('recovery-modal'));
  onClick('btn-launch-10m', () => launchRecoverySprint(10));
  onClick('btn-launch-15m', () => launchRecoverySprint(15));
  onClick('btn-export-csv', exportCsv);
  onClick('btn-copy-json', () => { void copyBackupJson(); });
  onClick('btn-paste-json', () => openPasteBackupModal(false));
  onClick('btn-close-paste-backup', () => closeModal('paste-backup-modal'));
  onClick('btn-paste-backup-cancel', () => closeModal('paste-backup-modal'));
  onClick('btn-paste-backup-apply', () => { applyBackupJsonText(byId('input-paste-backup').value); });
  onClick('btn-export', exportBackup);
  onClick('btn-import', () => triggerBackupImportFile(false));
  byId('input-import-file').addEventListener('change', (ev) => { importBackup(ev.target.files[0]); ev.target.value = ''; });

}

function wireGlobalLifecycleEvents() {
  // Global keyboard handler: WAI-ARIA tablists, Modal Tab Focus Trap, Esc & shortcuts
  document.addEventListener('keydown', (ev) => {
    const tab = ev.target?.closest?.('[role="tab"]');
    const list = tab?.closest('[role="tablist"]');
    if (tab && list) {
      const tabs = Array.from(list.querySelectorAll('[role="tab"]')).filter((t) => !t.disabled && !t.hidden);
      if (tabs.length >= 2) {
        const idx = tabs.indexOf(tab);
        let nextIdx = -1;
        if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx >= 0) {
          ev.preventDefault();
          tabs[nextIdx].focus();
          tabs[nextIdx].click();
          return;
        }
      }
    }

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
        resetNotesSearch(); renderNotesSearch(); byId('notes-textarea').focus();
      } else if (openModalEl) closeModal(openModalEl.id);
      else if (viewUi.activeView === 'insights') setWorkspaceView('focus');
      else if (timer.intervalsOpen) { timer.intervalsOpen = false; renderDurations(); }
      else if (viewUi.weekdayFloorsOpen) { viewUi.weekdayFloorsOpen = false; renderFloorAndStats(); }
      else if (viewUi.focusMode) setFocusMode(false);
      return;
    }

    const tag = ev.target?.tagName || '';
    if (ev.repeat || ev.target?.isContentEditable || ev.ctrlKey || ev.metaKey || ev.altKey || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || openModalEl) return;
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
    } else if (ev.key === 'u' || ev.key === 'U') {
      ev.preventDefault();
      openRecoveryModal();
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
      if (timer.running) writeLiveTimer();
      storage.flushEmergencySync();
    } else {
      startCalendarGuard();
      checkMidnightRollover();
      tickTimer();
      if (timer.running) void acquireWakeLock();
      else if (remoteSyncPending) void maybeApplyRemoteSync();
    }
  });

  window.addEventListener('pagehide', () => {
    releaseWakeLock();
    if (timer.running) writeLiveTimer();
    storage.flushEmergencySync();
  });
}

function wireEvents() {
  wireInsightsEvents();
  wireHeaderAndModalEvents();
  wireSyncAndNotesEvents();
  wireGoalManagerEvents();
  wireStageAndTimerEvents();
  wireGuardrailsAndLogEvents();
  wireSettingsAndBackupEvents();
  wireGlobalLifecycleEvents();
}
