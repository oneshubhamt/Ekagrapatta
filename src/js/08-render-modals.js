/* =========================================================================
 * 5A. MODAL RENDERERS (GOAL MANAGER, SETTINGS/GUIDE, MANUAL LOG & REST MENU)
 * ========================================================================= */
function renderGoalManager(syncInputs = true) {
  const modal = byId('goal-manager-modal');
  if (modal.hidden) return;

  const ordered = orderedGoalsList();

  if (!findGoalById(gm.selectedGoalId)) gm.selectedGoalId = getActiveGoal().id;

  byId('gm-goal-list').replaceChildren(...ordered.map((g) => {
    const sel = !gm.creating && g.id === gm.selectedGoalId;
    const isTrack = g.kind === 'track';
    const dotCls = g.status === 'active' ? (isTrack ? 'dot is-track' : 'dot') : 'dot is-muted';
    return el('button', {
      type: 'button',
      'aria-pressed': String(sel),
      className: 'gm-tab row gap-xs' + (isTrack ? ' is-track' : '') + (sel ? ' is-selected' : '') + (g.status === 'archived' ? ' is-archived' : ''),
      dataset: { gmGoalId: g.id }
    },
      el('span', { className: dotCls, 'aria-hidden': 'true' }),
      el('span', null, g.name),
      g.status === 'archived' && el('span', { className: 'txt-xs muted' }, '(Arc)')
    );
  }));

  const newGoalBtn = byId('btn-gm-new');
  const goalsAtCap = state.goals.length >= MAX_GOALS;
  newGoalBtn.disabled = goalsAtCap;
  newGoalBtn.title = goalsAtCap ? `Limit of ${MAX_GOALS} Goals/Tracks reached (delete an archived item first)` : 'Create a new Goal or Track';
  byId('gm-create-panel').hidden = !gm.creating;
  byId('gm-edit-panel').hidden = gm.creating;

  if (gm.creating) {
    setActiveTab('gm-new-kind-goal', gm.newKind === 'goal', 'aria-pressed');
    setActiveTab('gm-new-kind-track', gm.newKind === 'track', 'aria-pressed');
    return;
  }

  const g = findGoalById(gm.selectedGoalId) || getActiveGoal();
  gm.editKind = g.kind;

  const statusWord = g.status === 'active' ? 'Active' : (g.status === 'parked' ? 'Parked' : 'Archived');
  const kindWord = g.kind === 'track' ? 'Track' : 'Goal';
  byId('gm-status-label').textContent = `${statusWord} ${kindWord}`;

  setActiveTab('gm-edit-kind-goal', gm.editKind === 'goal', 'aria-pressed');
  setActiveTab('gm-edit-kind-track', gm.editKind === 'track', 'aria-pressed');

  if (syncInputs) {
    byId('gm-edit-name').value = g.name;
    byId('gm-edit-date').value = g.targetDate || '';
    byId('gm-edit-tentative').value = g.tentative || '';
  }

  const isAct = g.status === 'active';
  const isArc = g.status === 'archived';
  byId('btn-gm-activate').hidden = isAct;
  byId('btn-gm-archive').hidden = isAct || isArc;
  byId('btn-gm-restore').hidden = !isArc;
  const delBtn = byId('btn-gm-delete');
  delBtn.hidden = !isArc || state.goals.length <= 1;
  delBtn.textContent = gm.confirmDeleteId === g.id ? 'Confirm Delete' : 'Delete';

  const activeDomains = g.domains.filter((d) => !d.archived);
  const archivedDomains = g.domains.filter((d) => d.archived);
  const showPosture = getRailModules(state).posture;
  byId('gm-domains-kicker').textContent = showPosture ? 'Focus Domains (Posture Default & Stable Key)' : 'Focus Domains (Stable Key)';
  byId('gm-domain-count').textContent = `${activeDomains.length} active`;
  const addPosBtn = byId('btn-gm-add-posture');
  addPosBtn.hidden = !showPosture;
  addPosBtn.textContent = gm.addDomainPosture === 'standing' ? 'Standing' : 'Seated';
  const domainsAtCap = g.domains.length >= MAX_DOMAINS_PER_GOAL;
  byId('gm-add-domain-input').disabled = domainsAtCap;
  byId('btn-gm-add-domain').disabled = domainsAtCap;
  byId('btn-gm-add-domain').title = domainsAtCap ? `Limit of ${MAX_DOMAINS_PER_GOAL} domains (including archived) reached` : 'Add Focus Domain';

  byId('gm-domain-list').replaceChildren(...activeDomains.map((d) => {
    const isRenaming = gm.renamingDomainId === d.id;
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
          dataset: { gmTogglePosture: d.id },
          title: 'Toggle default Seated / Standing posture'
        }, d.defaultPosture === 'standing' ? 'Standing' : 'Seated'),
        isRenaming
          ? el('button', { type: 'button', className: 'btn-sage btn-xs', dataset: { gmSaveRename: d.id } }, 'Save')
          : el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { gmStartRename: d.id } }, 'Rename'),
        !isRenaming && el('button', {
          type: 'button',
          className: 'btn-ghost btn-xs',
          disabled: activeDomains.length <= 1,
          dataset: { gmArchiveDomain: d.id },
          title: activeDomains.length <= 1 ? 'Each Goal/Track needs at least 1 active Domain' : 'Archive Focus Domain'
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
          el('button', { type: 'button', className: 'btn-xs', dataset: { gmRestoreDomain: d.id } }, 'Restore')
        )
      )
    );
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

  const isDirect = state.voice === 'direct';
  setActiveTab('btn-voice-calm', !isDirect, 'aria-pressed');
  setActiveTab('btn-voice-direct', isDirect, 'aria-pressed');
  byId('settings-voice-note').textContent = getVoiceCopy(state.voice).voiceNote;
  byId('settings-backup-freshness').textContent = formatBackupFreshness(state.lastBackupAt);

  const rs = sanitizeRailState(state.railState);
  setActiveTab('btn-rail-auto', rs === 'auto', 'aria-pressed');
  setActiveTab('btn-rail-open', rs === 'open', 'aria-pressed');
  setActiveTab('btn-rail-collapsed', rs === 'collapsed', 'aria-pressed');
  byId('settings-rail-note').textContent = rs === 'auto'
    ? 'Auto: collapsed in Calm mode, open in Direct mode. Clicking Hide / Expand persists your choice.'
    : (rs === 'open'
        ? 'Panel stays open across reloads until collapsed.'
        : 'Panel stays collapsed beneath the centered stage until expanded.');

  const mods = getRailModules(state);
  byId('chk-mod-posture').checked = mods.posture;
  byId('chk-mod-cues').checked = mods.cues;
  byId('chk-mod-sleep').checked = mods.sleep;
  byId('settings-cues-hidden-note').hidden = mods.cues;

  const rules = getFrictionRules(state);
  const isCustom = Array.isArray(state.frictionRules) && state.frictionRules.length > 0;
  byId('settings-cues-count').textContent = `${rules.length}/${MAX_FRICTION_RULES}${isCustom ? ' · Custom' : ' · Default'}`;
  byId('btn-cues-reset-default').hidden = !isCustom;
  byId('btn-cues-add').disabled = rules.length >= MAX_FRICTION_RULES;
  byId('settings-cue-add-input').disabled = rules.length >= MAX_FRICTION_RULES;

  byId('settings-cues-list').replaceChildren(...rules.map((r, idx) => {
    const editing = settingsUi.editingRuleId === r.id;
    return el('div', { className: 'gm-domain-row cue-row between' },
      editing
        ? el('input', {
            type: 'text',
            className: 'text-field gm-domain-input flex-1',
            value: r.text,
            maxLength: 96,
            dataset: { cueInput: r.id },
            'aria-label': 'Edit daily cue text'
          })
        : el('span', { className: 'gm-domain-name flex-1', title: r.text }, r.text),
      el('div', { className: 'row gap-xs cue-row-actions' },
        !editing && el('button', {
          type: 'button',
          className: 'btn-ghost btn-xs',
          disabled: idx === 0,
          dataset: { cueMove: r.id, cueDir: '-1' },
          'aria-label': `Move "${r.text}" up`,
          title: 'Move up'
        }, '↑'),
        !editing && el('button', {
          type: 'button',
          className: 'btn-ghost btn-xs',
          disabled: idx === rules.length - 1,
          dataset: { cueMove: r.id, cueDir: '1' },
          'aria-label': `Move "${r.text}" down`,
          title: 'Move down'
        }, '↓'),
        editing
          ? el('button', { type: 'button', className: 'btn-sage btn-xs', dataset: { cueSave: r.id } }, 'Save')
          : el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { cueEdit: r.id } }, 'Edit'),
        !editing && el('button', {
          type: 'button',
          className: 'btn-ghost btn-xs',
          disabled: rules.length <= 1,
          dataset: { cueDel: r.id },
          'aria-label': `Remove "${r.text}"`,
          title: rules.length <= 1 ? 'Keep at least 1 checklist item' : 'Remove item'
        }, '×')
      )
    );
  }));
}

function renderManualLogModal() {
  const selectableGoals = [
    ...state.goals.filter((g) => g.status === 'active'),
    ...state.goals.filter((g) => g.status === 'parked')
  ];
  const chosenGoal = selectableGoals.find((g) => g.id === mlUi.goalId) || getActiveGoal();
  mlUi.goalId = chosenGoal.id;
  const openDomains = getActiveDomains(chosenGoal);
  const chosenDom = openDomains.find((d) => d.id === mlUi.domainId) || openDomains[0];
  mlUi.domainId = chosenDom.id;

  const sel = byId('ml-goal-select');
  sel.replaceChildren(...selectableGoals.map((g) =>
    el('option', { value: g.id },
      `${g.name}${g.status === 'active' ? ' (Active)' : ' (Parked)'}`
    )
  ));
  sel.value = chosenGoal.id;

  byId('ml-domain-chips').replaceChildren(...openDomains.map((d) => {
    const active = d.id === chosenDom.id;
    return el('button', {
      type: 'button',
      className: 'chip' + (active ? ' is-active' : ''),
      dataset: { mlDomainId: d.id },
      'aria-pressed': String(active)
    }, d.name);
  }));

  byId('ml-dur-presets').replaceChildren(...MANUAL_DUR_PRESETS.map((m) =>
    el('button', {
      type: 'button',
      className: 'preset-btn' + (mlUi.minutes === m ? ' is-active' : ''),
      dataset: { mlPresetMin: String(m) }
    }, `${m}m`)
  ));

  const minInp = byId('ml-minutes');
  if (document.activeElement !== minInp) minInp.value = String(mlUi.minutes);

  byId('ml-posture-group').hidden = !getRailModules(state).posture;
  const seated = mlUi.posture === 'seated';
  setActiveTab('ml-posture-seated', seated, 'aria-pressed');
  setActiveTab('ml-posture-standing', !seated, 'aria-pressed');
  byId('ml-rating-pills').replaceChildren(...buildRatingPills(mlUi.rating, 'mlRating'));
}

function renderRestMenuModal() {
  const modal = byId('rest-menu-modal');
  if (modal.hidden) return;
  const { cueText } = getRestCopyHelpers();
  byId('rest-menu-cue').textContent = cueText;
  byId('rest-menu-options-list').replaceChildren(...buildRestOptionButtons('Next Pick'));
}
