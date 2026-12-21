/* =========================================================================
 * 5A. MODAL RENDERERS (GOAL MANAGER, SETTINGS/GUIDE & MANUAL LOG)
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

  const readOnly = storage.getMode() === 'readonly';
  const newGoalBtn = byId('btn-gm-new');
  const goalsAtCap = state.goals.length >= MAX_GOALS;
  newGoalBtn.disabled = readOnly || goalsAtCap;
  newGoalBtn.title = goalsAtCap ? `Limit of ${MAX_GOALS} Goals/Tracks reached (delete an archived item first)` : 'Create a new Goal or Track';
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
  const statusWord = g.status === 'active' ? 'Active' : (g.status === 'parked' ? 'Parked' : 'Archived');
  const kindWord = g.kind === 'track' ? 'Track' : 'Goal';
  byId('gm-status-label').textContent = `${statusWord} ${kindWord}`;

  setActiveTab('gm-edit-kind-goal', g.kind === 'goal', 'aria-pressed');
  setActiveTab('gm-edit-kind-track', g.kind === 'track', 'aria-pressed');
  byId('gm-edit-kind-goal').disabled = readOnly;
  byId('gm-edit-kind-track').disabled = readOnly;

  const editNameInp = byId('gm-edit-name');
  const editDateInp = byId('gm-edit-date');
  const editTentInp = byId('gm-edit-tentative');
  editNameInp.readOnly = readOnly;
  editTentInp.readOnly = readOnly;
  editDateInp.disabled = readOnly;
  if (syncInputs) {
    editNameInp.value = g.name;
    editDateInp.value = g.targetDate || '';
    editTentInp.value = g.tentative || '';
  }

  const isAct = g.status === 'active';
  const isArc = g.status === 'archived';
  byId('btn-gm-save').disabled = readOnly;
  byId('btn-gm-activate').hidden = isAct;
  byId('btn-gm-activate').disabled = readOnly;
  byId('btn-gm-archive').hidden = isAct || isArc;
  byId('btn-gm-archive').disabled = readOnly;
  byId('btn-gm-restore').hidden = !isArc;
  byId('btn-gm-restore').disabled = readOnly;
  const delBtn = byId('btn-gm-delete');
  delBtn.hidden = !isArc || state.goals.length <= 1;
  delBtn.disabled = readOnly;
  delBtn.textContent = gm.confirmDeleteId === g.id ? 'Confirm Delete' : 'Delete';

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
          el('button', { type: 'button', className: 'btn-xs', disabled: readOnly, dataset: { gmRestoreDomain: d.id } }, 'Restore')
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

  const mods = getRailModules(state);
  const anyMod = mods.posture || mods.cues || mods.sleep;
  const rs = sanitizeRailState(state.railState);
  setActiveTab('btn-rail-auto', rs === 'auto', 'aria-pressed');
  setActiveTab('btn-rail-open', rs === 'open', 'aria-pressed');
  setActiveTab('btn-rail-collapsed', rs === 'collapsed', 'aria-pressed');
  byId('btn-rail-auto').disabled = !anyMod;
  byId('btn-rail-open').disabled = !anyMod;
  byId('btn-rail-collapsed').disabled = !anyMod;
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
  byId('chk-rest-rating-prompt').checked = state.restRatingPrompt !== false;

  const readOnly = storage.getMode() === 'readonly';
  const scale = sanitizeTextScale(state.textScale);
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
  for (const k of DESIGN_CRAFT_KEYS) {
    const cb = byId(`chk-craft-${k}`);
    cb.checked = craft[k];
    cb.disabled = readOnly;
  }

  const rituals = getRestActivities(state);
  const ritualsCustom = Array.isArray(state.restActivities) && state.restActivities.length > 0;
  const ritualsAtCap = rituals.length >= MAX_REST_ACTIVITIES;
  byId('settings-rituals-count').textContent = `${rituals.length}/${MAX_REST_ACTIVITIES}${ritualsCustom ? ' · Custom' : ' · Default'}`;
  const ritualsOpen = Boolean(settingsUi.ritualsOpen);
  byId('btn-toggle-settings-rituals').setAttribute('aria-expanded', String(ritualsOpen));
  byId('settings-rituals-caret').textContent = ritualsOpen ? '▾' : '▸';
  byId('settings-rituals-body').hidden = !ritualsOpen;
  if (ritualsOpen) {
    byId('btn-rituals-reset-default').hidden = !ritualsCustom;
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
            disabled: idx === 0,
            dataset: { ritualMove: r.id, ritualDir: '-1' },
            'aria-label': `Move "${r.title}" up`,
            title: 'Move up'
          }, '↑'),
          !editing && el('button', {
            type: 'button',
            className: 'btn-ghost btn-xs',
            disabled: idx === rituals.length - 1,
            dataset: { ritualMove: r.id, ritualDir: '1' },
            'aria-label': `Move "${r.title}" down`,
            title: 'Move down'
          }, '↓'),
          editing
            ? el('button', { type: 'button', className: 'btn-sage btn-xs', dataset: { ritualSave: r.id } }, 'Save')
            : el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { ritualEdit: r.id } }, 'Edit'),
          editing
            ? el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { ritualCancel: r.id } }, 'Cancel')
            : el('button', {
                type: 'button',
                className: 'btn-ghost btn-xs',
                disabled: rituals.length <= 1,
                dataset: { ritualDel: r.id },
                'aria-label': `Remove "${r.title}"`,
                title: rituals.length <= 1 ? 'Keep at least 1 rest ritual' : 'Remove ritual'
              }, '×')
        )
      );
    }));
  }

  const rules = getFrictionRules(state);
  const isCustom = Array.isArray(state.frictionRules) && state.frictionRules.length > 0;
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
        editing
          ? el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { cueCancel: r.id } }, 'Cancel')
          : el('button', {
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

  const readOnly = storage.getMode() === 'readonly';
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
  byId('ml-rating-pills').replaceChildren(...buildRatingPills(mlUi.rating, 'mlRating'));
}

