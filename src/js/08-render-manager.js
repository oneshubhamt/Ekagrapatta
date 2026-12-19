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
      role: 'tab',
      'aria-selected': String(sel),
      className: 'gm-tab row gap-xs' + (isTrack ? ' is-track' : '') + (sel ? ' is-selected' : '') + (g.status === 'archived' ? ' is-archived' : ''),
      dataset: { gmGoalId: g.id }
    },
      el('span', { className: dotCls, 'aria-hidden': 'true' }),
      el('span', null, g.name),
      g.status === 'archived' && el('span', { className: 'txt-xs muted' }, '(Arc)')
    );
  }));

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
  byId('gm-domain-count').textContent = `${activeDomains.length} active`;
  byId('btn-gm-add-posture').textContent = gm.addDomainPosture === 'standing' ? 'Standing' : 'Seated';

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
        !isRenaming && el('button', {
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
