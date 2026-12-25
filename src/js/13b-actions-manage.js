/* =========================================================================
 * 6B. SETTINGS, FLOOR RHYTHM, SEASONS, DAYLINE & BACKUP / EXPORT ACTIONS
 * ========================================================================= */
function openSettingsModal(tab = 'prefs', focusSelector = null) {
  settingsUi.tab = tab === 'guide' ? 'guide' : 'prefs';
  settingsUi.editingRuleId = null;
  settingsUi.editingRestId = null;
  settingsUi.ritualsOpen = focusSelector === '#settings-ritual-add-title';
  settingsUi.cuesOpen = false;
  settingsUi.seasonsOpen = focusSelector === '#btn-toggle-settings-seasons';
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  openModal('settings-modal', focusSelector, () => {
    renderSettingsModal();
    if (settingsUi.ritualsOpen) {
      byId('settings-rituals-panel')?.scrollIntoView?.({ block: 'nearest' });
    } else if (settingsUi.seasonsOpen) {
      byId('btn-toggle-settings-seasons')?.scrollIntoView?.({ block: 'nearest' });
    } else if (focusSelector === '#settings-day-start') {
      byId('settings-day-rhythm-panel')?.scrollIntoView?.({ block: 'nearest' });
    } else if (focusSelector === '#btn-floor-unit-blocks') {
      byId('settings-floor-rhythm-panel')?.scrollIntoView?.({ block: 'nearest' });
    }
  });
}

function setSettingsTab(nextTab) {
  const clean = nextTab === 'guide' ? 'guide' : 'prefs';
  settingsUi.tab = clean;
  settingsUi.editingRuleId = null;
  settingsUi.editingRestId = null;
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  renderSettingsModal();
  syncAppNav('replace');
  return true;
}


function findTodayOrphanFrictionKeys(todayKey, validIds) {
  const fric = state.days[todayKey]?.friction;
  if (!fric) return [];
  return Object.keys(fric).filter((k) => !validIds.has(k));
}

function setAppVoice(nextVoice) {
  const v = nextVoice === 'direct' ? 'direct' : 'calm';
  if (state.config.voice === v) return;
  if (!ensureWritable()) return;
  storage.mutateConfig(() => { state.config.voice = v; }, { immediate: true });
  renderAll();
  showToast(`Voice switched to ${v === 'direct' ? 'Direct' : 'Calm'}.`);
}

function setRailState(nextState) {
  const rs = sanitizeRailState(nextState);
  if (state.device.railState === rs) return;
  if (!ensureWritable()) return;
  storage.mutateDevice(() => { state.device.railState = rs; });
  renderGuardrails();
  renderSettingsModal();
}

function toggleRailExpanded() {
  if (!hasAnyRailModule(state)) return;
  if (!ensureWritable()) return;
  const next = isRailExpanded(state) ? 'collapsed' : 'open';
  storage.mutateDevice(() => { state.device.railState = next; });
  runViewTransition(() => {
    renderGuardrails();
    renderSettingsModal();
  }, 'layout');
}

function setRailModule(modKey, enabled) {
  if (modKey !== 'posture' && modKey !== 'cues' && modKey !== 'sleep') return;
  if (!ensureWritable()) {
    renderSettingsModal();
    return;
  }
  const next = Boolean(enabled);
  storage.mutateDevice(() => {
    state.device.railModules = { ...getRailModules(state), [modKey]: next };
  });
  renderAll();
}

function setRestRatingPrompt(enabled) {
  if (!ensureWritable()) {
    renderSettingsModal();
    return false;
  }
  const next = Boolean(enabled);
  if (state.config.restRatingPrompt === next) return false;
  storage.mutateConfig(() => { state.config.restRatingPrompt = next; }, { immediate: true });
  renderRestView();
  renderSettingsModal();
  return true;
}

function convertRhythmProfileUnit(prof, fromUnit, toUnit, focusMin) {
  const fromU = sanitizeFloorUnit(fromUnit);
  const toU = sanitizeFloorUnit(toUnit);
  if (fromU === toU) return sanitizeRhythmProfile(prof, toU, prof?.week === null);
  const std = convertFloorValue(prof.modes.standard, fromU, toU, focusMin, 1);
  const rest = convertFloorValue(prof.modes.rest, fromU, toU, focusMin, 0);
  const light = convertFloorValue(prof.modes.light, fromU, toU, focusMin, 0);
  const sprint = convertFloorValue(prof.modes.sprint, fromU, toU, focusMin, 1);
  const lightOff = -convertFloorValue(Math.abs(prof.offsets.light), fromU, toU, focusMin, 0);
  const sprintOff = convertFloorValue(Math.abs(prof.offsets.sprint), fromU, toU, focusMin, 0);
  return sanitizeRhythmProfile({
    modeCalc: prof.modeCalc,
    modes: { rest, light, standard: std, sprint },
    offsets: { light: lightOff, sprint: sprintOff },
    week: prof.week
  }, toU, prof.week === null);
}

function switchProfileModeCalc(prof, unit, nextCalc) {
  const u = sanitizeFloorUnit(unit);
  const cleanCalc = sanitizeModeCalc(nextCalc);
  const copy = cloneRhythmProfile(prof);
  if (copy.modeCalc === cleanCalc) return copy;
  if (cleanCalc === 'explicit') {
    copy.modes.light = computeScheduledModeFloor(copy, u, 'light');
    copy.modes.sprint = computeScheduledModeFloor(copy, u, 'sprint');
  } else {
    const std = copy.modes.standard;
    copy.offsets.light = Math.min(0, copy.modes.light - std);
    copy.offsets.sprint = Math.max(0, copy.modes.sprint - std);
  }
  copy.modeCalc = cleanCalc;
  return sanitizeRhythmProfile(copy, u, copy.week === null);
}

function stepProfileModeValue(prof, unit, modeKey, delta) {
  if (!DAY_MODES.includes(modeKey)) return null;
  const u = sanitizeFloorUnit(unit);
  const copy = cloneRhythmProfile(prof);
  const isRelOffset = copy.modeCalc === 'relative' && (modeKey === 'light' || modeKey === 'sprint');
  const bag = isRelOffset ? copy.offsets : copy.modes;
  const prev = bag[modeKey];
  bag[modeKey] = prev + Number(delta || 0);
  const next = sanitizeRhythmProfile(copy, u, copy.week === null);
  const after = isRelOffset ? next.offsets[modeKey] : next.modes[modeKey];
  return after === prev ? null : next;
}

function setFloorUnit(nextUnit) {
  const clean = sanitizeFloorUnit(nextUnit);
  if (sanitizeFloorUnit(state.config.floorUnit) === clean) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const converted = convertRhythmProfileUnit(state.config.defaultRhythm, state.config.floorUnit, clean, state.config.focusMin);
  storage.mutateConfig(() => {
    state.config.floorUnit = clean;
    state.config.defaultRhythm = converted;
  }, { immediate: true });
  invalidateViews(['all']);
  showToast(`Floor unit switched to ${clean === 'minutes' ? 'Minutes' : 'Blocks'}.`);
  return true;
}

function setFloorModeCalc(nextCalc) {
  const clean = sanitizeModeCalc(nextCalc);
  if (sanitizeModeCalc(state.config.defaultRhythm?.modeCalc) === clean) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const nextProf = switchProfileModeCalc(state.config.defaultRhythm, state.config.floorUnit, clean);
  storage.mutateConfig(() => {
    state.config.defaultRhythm = nextProf;
  }, { immediate: true });
  invalidateViews(['all']);
  return true;
}

function stepDefaultFloorMode(modeKey, delta) {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const nextProf = stepProfileModeValue(state.config.defaultRhythm, state.config.floorUnit, modeKey, delta);
  if (!nextProf) return false;
  storage.mutateConfig(() => {
    state.config.defaultRhythm = nextProf;
  }, { immediate: true });
  invalidateViews(['all']);
  return true;
}

function cycleDefaultWeekdayMode(dowKey) {
  if (!WEEKDAYS.some((w) => w.key === dowKey)) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const cur = state.config.defaultRhythm?.week?.[dowKey] || 'standard';
  const nextMode = DAY_MODE_CYCLE[(DAY_MODE_CYCLE.indexOf(cur) + 1) % DAY_MODE_CYCLE.length];
  storage.mutateConfig(() => {
    state.config.defaultRhythm = sanitizeRhythmProfile({
      ...state.defaultRhythm,
      week: { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK), [dowKey]: nextMode }
    }, state.config.floorUnit, false);
  }, { immediate: true });
  invalidateViews(['all']);
  return true;
}

function resetDefaultWeekRhythm() {
  if (!ensureWritable()) return false;
  storage.mutateConfig(() => {
    state.config.defaultRhythm = sanitizeRhythmProfile({
      ...state.defaultRhythm,
      week: { ...DEFAULT_RHYTHM_WEEK }
    }, state.config.floorUnit, false);
  }, { immediate: true });
  invalidateViews(['all']);
  showToast('Weekly rhythm reset to Standard for all days.');
  return true;
}

function loadSeasonDraftFromProfile(unit, prof) {
  settingsUi.seasonDraftUnit = sanitizeFloorUnit(unit);
  settingsUi.seasonDraftModeCalc = sanitizeModeCalc(prof?.modeCalc);
  settingsUi.seasonDraftModes = { ...(prof?.modes || DEFAULT_FLOOR_MODES[settingsUi.seasonDraftUnit]) };
  settingsUi.seasonDraftOffsets = { ...(prof?.offsets || DEFAULT_FLOOR_OFFSETS[settingsUi.seasonDraftUnit]) };
  settingsUi.seasonDraftCustomWeek = Boolean(prof?.week);
  settingsUi.seasonDraftWeek = prof?.week ? { ...prof.week } : { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) };
}

function openRhythmSeasonForm(editId = null) {
  if (!ensureWritable()) return false;
  const existing = editId ? (state.config.seasons || []).find((sn) => sn.id === editId) : null;
  if (!existing && (state.config.seasons || []).length >= MAX_RHYTHM_SEASONS) {
    showToast(`Limit of ${MAX_RHYTHM_SEASONS} rhythm seasons reached.`);
    return false;
  }
  settingsUi.seasonsOpen = true;
  settingsUi.seasonFormOpen = true;
  if (existing) {
    settingsUi.editingSeasonId = existing.id;
    byId('season-name-input').value = existing.name;
    byId('season-start-input').value = existing.startDate;
    byId('season-end-input').value = existing.endDate;
    byId('season-note-input').value = existing.note || '';
    loadSeasonDraftFromProfile(existing.unit, existing);
  } else {
    settingsUi.editingSeasonId = null;
    let defaultStart = getActiveDateKey();
    for (const sn of (state.config.seasons || [])) {
      const candidateEnd = dateKeyOffset(defaultStart, 29);
      if (sn && sn.startDate <= candidateEnd && sn.endDate >= defaultStart) {
        defaultStart = dateKeyOffset(sn.endDate, 1);
      }
    }
    byId('season-name-input').value = '';
    byId('season-start-input').value = defaultStart;
    byId('season-end-input').value = dateKeyOffset(defaultStart, 29);
    byId('season-note-input').value = '';
    loadSeasonDraftFromProfile(state.config.floorUnit, { ...state.defaultRhythm, week: null });
  }
  renderSettingsModal();
  byId('season-name-input')?.focus();
  return true;
}

function cloneCurrentRhythmIntoSeasonForm() {
  if (!ensureWritable()) return false;
  loadSeasonDraftFromProfile(state.config.floorUnit, { ...state.defaultRhythm, week: settingsUi.seasonDraftCustomWeek ? state.config.defaultRhythm.week : null });
  renderSettingsModal();
  showToast('Pre-filled season floors from your current rhythm.');
  return true;
}

function closeRhythmSeasonForm() {
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  renderSettingsModal();
}

function setSeasonDraftUnit(nextUnit) {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const clean = sanitizeFloorUnit(nextUnit);
  if (settingsUi.seasonDraftUnit === clean) return false;
  const curProf = getSeasonDraftProfile();
  const conv = convertRhythmProfileUnit(curProf, settingsUi.seasonDraftUnit, clean, state.config.focusMin);
  settingsUi.seasonDraftUnit = clean;
  settingsUi.seasonDraftModes = { ...conv.modes };
  settingsUi.seasonDraftOffsets = { ...conv.offsets };
  renderSettingsModal();
  return true;
}

function setSeasonDraftModeCalc(nextCalc) {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const clean = sanitizeModeCalc(nextCalc);
  if (settingsUi.seasonDraftModeCalc === clean) return false;
  const switched = switchProfileModeCalc(getSeasonDraftProfile(), settingsUi.seasonDraftUnit, clean);
  settingsUi.seasonDraftModeCalc = switched.modeCalc;
  settingsUi.seasonDraftModes = { ...switched.modes };
  settingsUi.seasonDraftOffsets = { ...switched.offsets };
  renderSettingsModal();
  return true;
}

function stepSeasonDraftMode(modeKey, delta) {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const nextProf = stepProfileModeValue(getSeasonDraftProfile(), settingsUi.seasonDraftUnit, modeKey, delta);
  if (!nextProf) return false;
  settingsUi.seasonDraftModes = { ...nextProf.modes };
  settingsUi.seasonDraftOffsets = { ...nextProf.offsets };
  renderSettingsModal();
  return true;
}

function setSeasonDraftCustomWeek(enabled) {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  settingsUi.seasonDraftCustomWeek = Boolean(enabled);
  if (settingsUi.seasonDraftCustomWeek && !settingsUi.seasonDraftWeek) {
    settingsUi.seasonDraftWeek = { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) };
  }
  renderSettingsModal();
  return true;
}

function cycleSeasonDraftWeekday(dowKey) {
  if (!WEEKDAYS.some((w) => w.key === dowKey)) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const wk = settingsUi.seasonDraftWeek || { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) };
  const cur = wk[dowKey] || 'standard';
  wk[dowKey] = DAY_MODE_CYCLE[(DAY_MODE_CYCLE.indexOf(cur) + 1) % DAY_MODE_CYCLE.length];
  settingsUi.seasonDraftWeek = wk;
  renderSettingsModal();
  return true;
}

function saveRhythmSeason() {
  if (!ensureWritable()) return false;
  const name = byId('season-name-input').value.trim().slice(0, 48);
  const startDate = byId('season-start-input').value;
  const endDate = byId('season-end-input').value;
  const note = byId('season-note-input').value.trim().slice(0, 160);
  if (!name) { showToast('Enter a season name.'); byId('season-name-input').focus(); return false; }
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) { showToast('Choose valid start and end dates.'); return false; }
  if (endDate < startDate) { showToast('End date must be on or after start date.'); byId('season-end-input').focus(); return false; }

  const editId = settingsUi.editingSeasonId;
  const others = (state.config.seasons || []).filter((sn) => sn.id !== editId);
  const conflict = others.find((sn) => startDate <= sn.endDate && endDate >= sn.startDate);
  if (conflict) {
    showToast(`Dates overlap with season "${conflict.name}" (${conflict.startDate}–${conflict.endDate}).`);
    return false;
  }
  const unit = sanitizeFloorUnit(settingsUi.seasonDraftUnit);
  const prof = getSeasonDraftProfile(unit);
  const rec = {
    id: editId || makeId('sea'),
    name,
    startDate,
    endDate,
    unit,
    ...prof,
    note
  };
  const nextList = sanitizeRhythmSeasons([...others, rec], state.config.floorUnit);
  if (!storage.mutateConfig(() => { state.config.seasons = nextList; }, { immediate: true })) return false;
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  invalidateViews(['all']);
  showToast(editId ? `Updated season "${name}".` : `Added rhythm season "${name}".`);
  return true;
}

function deleteRhythmSeason(id) {
  if (!ensureWritable()) return false;
  const existing = (state.config.seasons || []).find((sn) => sn.id === id);
  if (!existing) return false;
  if (!storage.mutateConfig(() => {
    state.config.seasons = (state.config.seasons || []).filter((sn) => sn.id !== id);
  }, { immediate: true })) return false;
  if (settingsUi.editingSeasonId === id) {
    settingsUi.seasonFormOpen = false;
    settingsUi.editingSeasonId = null;
  }
  invalidateViews(['all']);
  showToast(`Removed season "${existing.name}".`);
  return true;
}

function setDayRhythm(opts = {}) {
  if (!ensureWritable()) {
    renderSettingsModal();
    return false;
  }
  const curCut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const curWin = sanitizeDayWindow(state.config.dayWindow, curCut);
  const hasStart = opts.dayStartMin !== undefined && opts.dayStartMin !== null;
  const hasEnd = opts.dayEndMin !== undefined && opts.dayEndMin !== null;
  const hasCut = opts.dayCutoffMin !== undefined && opts.dayCutoffMin !== null;

  let nextCut = hasCut ? sanitizeDayCutoff(opts.dayCutoffMin) : curCut;
  let rawStart = hasStart ? clampInt(opts.dayStartMin, 0, 1380, curWin.dayStartMin) : curWin.dayStartMin;
  let rawEnd = hasEnd ? clampInt(opts.dayEndMin, 60, MAX_DAY_END_MIN, curWin.dayEndMin) : curWin.dayEndMin;

  // Smart wrap: picking an End time earlier than Start within 01:00..06:00 wraps past midnight (+1)
  if (hasEnd && rawEnd <= rawStart && rawEnd <= MAX_DAY_CUTOFF_MIN) {
    rawEnd += 1440;
  }

  // Smart coupling: past-midnight End auto-raises cutoff with a 2h buffer (capped at 06:00 and <= rawStart);
  // earlier Start lowers cutoff when not explicitly set
  if (!hasCut && rawEnd > 1440) {
    const minCut = rawEnd - 1440;
    const bufferedCut = Math.min(MAX_DAY_CUTOFF_MIN, minCut + 120);
    const targetCut = Math.max(minCut, Math.min(rawStart, bufferedCut));
    if (nextCut < targetCut) nextCut = sanitizeDayCutoff(targetCut);
  }
  if (!hasCut && hasStart && rawStart < nextCut) {
    nextCut = sanitizeDayCutoff(rawStart);
  }
  const nextWin = sanitizeDayWindow({ dayStartMin: rawStart, dayEndMin: rawEnd }, nextCut);

  if (nextCut === curCut && nextWin.dayStartMin === curWin.dayStartMin && nextWin.dayEndMin === curWin.dayEndMin) {
    renderSettingsModal();
    return false;
  }
  storage.mutateConfig(() => {
    state.config.dayCutoffMin = nextCut;
    state.config.dayWindow = nextWin;
  }, { immediate: true });
  planUi.studioPadBeforeMin = 0;
  planUi.studioPadAfterMin = 0;
  checkMidnightRollover();
  invalidateViews(['all']);
  return true;
}

function applyDayRhythmPreset(presetId) {
  const preset = DAY_RHYTHM_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  const ok = setDayRhythm({
    dayStartMin: preset.dayStartMin,
    dayEndMin: preset.dayEndMin,
    dayCutoffMin: preset.dayCutoffMin
  });
  if (ok) showToast(`Dayline set to ${preset.label} (${formatDayWindowSpan(preset.dayStartMin, preset.dayEndMin)}).`);
  return ok;
}

function setTextScale(nextScale) {
  const clean = sanitizeTextScale(nextScale);
  if (sanitizeTextScale(state.device.textScale) === clean) return false;
  if (!ensureWritable()) {
    renderSettingsModal();
    return false;
  }
  storage.mutateDevice(() => { state.device.textScale = clean; });
  applyThemeSurface(state.device.theme, state.device.grayscale, state.device.textScale);
  renderSettingsModal();
  return true;
}

function stepTextScale(delta) {
  const cur = sanitizeTextScale(state.device.textScale);
  const idx = TEXT_SCALES.indexOf(cur);
  const nextIdx = clampInt(idx + delta, 0, TEXT_SCALES.length - 1, idx);
  return setTextScale(TEXT_SCALES[nextIdx]);
}

function setDesignCraft(key, enabled) {
  if (!DESIGN_CRAFT_KEYS.includes(key)) return false;
  if (!ensureWritable()) {
    renderSettingsModal();
    return false;
  }
  const next = Boolean(enabled);
  const cur = getDesignCraft(state);
  if (cur[key] === next) return false;
  storage.mutateDevice(() => {
    state.device.designCraft = { ...cur, [key]: next };
  });
  applyDesignCraft();
  syncActiveFocusContext(false);
  renderStageChrome();
  renderRestView();
  renderSettingsModal();
  return true;
}

function swapListItem(list, id, dir) {
  const i = list.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const copy = list.slice();
  [copy[i], copy[j]] = [copy[j], copy[i]];
  return copy;
}

function toggleSettingsAccordion(section) {
  if (section === 'rituals') {
    settingsUi.ritualsOpen = !settingsUi.ritualsOpen;
    if (!settingsUi.ritualsOpen) settingsUi.editingRestId = null;
  } else if (section === 'cues') {
    if (!getRailModules(state).cues) return false;
    settingsUi.cuesOpen = !settingsUi.cuesOpen;
    if (!settingsUi.cuesOpen) settingsUi.editingRuleId = null;
  } else if (section === 'seasons') {
    settingsUi.seasonsOpen = !settingsUi.seasonsOpen;
    if (!settingsUi.seasonsOpen) {
      settingsUi.seasonFormOpen = false;
      settingsUi.editingSeasonId = null;
    }
  } else return false;
  renderSettingsModal();
  return true;
}

function startSettingsRowEdit(uiKey, id, listId, inputAttr) {
  settingsUi[uiKey] = id;
  renderSettingsModal();
  const inp = byId(listId).querySelector(`[${inputAttr}="${id}"]`);
  if (inp) { inp.focus(); inp.select(); }
}

function cancelSettingsRowEdit(uiKey, id, listId, editAttr) {
  settingsUi[uiKey] = null;
  renderSettingsModal();
  byId(listId).querySelector(`[${editAttr}="${id}"]`)?.focus();
}

function deleteSettingsRowAndFocus(id, getListFn, deleteFn, listId, editAttr, fallbackId) {
  const delIdx = getListFn().findIndex((r) => r.id === id);
  if (!deleteFn(id)) return;
  const next = getListFn();
  const row = next[Math.min(Math.max(0, delIdx), next.length - 1)];
  (row ? byId(listId).querySelector(`[${editAttr}="${row.id}"]`) : byId(fallbackId))?.focus();
}

function focusMovedRowControl(listId, moveAttr, dirAttr, editAttr, id, dir) {
  const listEl = byId(listId);
  const sameBtn = listEl.querySelector(`[${moveAttr}="${id}"][${dirAttr}="${dir}"]`);
  const oppBtn = listEl.querySelector(`[${moveAttr}="${id}"][${dirAttr}="${-dir}"]`);
  const tgt = (sameBtn && !sameBtn.disabled) ? sameBtn : ((oppBtn && !oppBtn.disabled) ? oppBtn : null);
  (tgt || listEl.querySelector(`[${editAttr}="${id}"]`))?.focus();
}

function mutateRestActivities(updater, toastMsg) {
  if (!ensureWritable()) return false;
  const curList = getRestActivities(state);
  const activeId = curList[clampInt(timer.selectedRestIdx, 0, Math.max(0, curList.length - 1), 0)]?.id || null;
  storage.mutateConfig(() => {
    const base = cloneRestActivities(getRestActivities(state));
    const next = updater(base);
    state.config.restActivities = sanitizeRestActivities(next);
    const nextIdx = resolveRestSelectionIdx(activeId);
    state.local.lastRestIdx = nextIdx;
    setTimerSelectedRestIdx(nextIdx);
  }, { local: true, immediate: true });
  renderRestView();
  renderSettingsModal();
  if (toastMsg) showToast(toastMsg);
  return true;
}

function addRestRitualFromSettings() {
  const titleInp = byId('settings-ritual-add-title');
  const descInp = byId('settings-ritual-add-desc');
  const title = titleInp.value.trim().slice(0, 64);
  const desc = descInp.value.trim().slice(0, 160);
  if (!title) { showToast('Enter a rest ritual title first.'); titleInp.focus(); return; }
  if (getRestActivities(state).length >= MAX_REST_ACTIVITIES) { showToast(`Limit of ${MAX_REST_ACTIVITIES} rest rituals reached.`); return; }
  if (mutateRestActivities((list) => [...list, { id: makeId('rest'), title, desc }], 'Added rest ritual.')) {
    titleInp.value = '';
    descInp.value = '';
  }
}

function saveRestRitualEdit(id) {
  const listEl = byId('settings-rituals-list');
  const tInp = listEl.querySelector(`[data-ritual-title-input="${id}"]`);
  const dInp = listEl.querySelector(`[data-ritual-desc-input="${id}"]`);
  const nextTitle = tInp ? tInp.value.trim().slice(0, 64) : '';
  const nextDesc = dInp ? dInp.value.trim().slice(0, 160) : '';
  settingsUi.editingRestId = null;
  if (!nextTitle) {
    renderSettingsModal();
    listEl.querySelector(`[data-ritual-edit="${id}"]`)?.focus();
    showToast('Rest ritual title cannot be empty.');
    return;
  }
  if (!mutateRestActivities((list) => list.map((r) => (r.id === id ? { ...r, title: nextTitle, desc: nextDesc } : r)), 'Updated rest ritual.')) {
    renderSettingsModal();
  }
  listEl.querySelector(`[data-ritual-edit="${id}"]`)?.focus();
}

function deleteRestActivity(id) {
  if (!ensureWritable()) return false;
  const curList = getRestActivities(state);
  if (curList.length <= 1) return false;
  const activeId = curList[clampInt(timer.selectedRestIdx, 0, Math.max(0, curList.length - 1), 0)]?.id || null;
  const next = cloneRestActivities(curList).filter((r) => r.id !== id);
  storage.mutateConfig(() => {
    state.config.restActivities = sanitizeRestActivities(next);
    const nextIdx = resolveRestSelectionIdx(activeId === id ? null : activeId);
    state.local.lastRestIdx = nextIdx;
    setTimerSelectedRestIdx(nextIdx);
  }, { local: true, immediate: true });
  renderRestView();
  renderSettingsModal();
  showToast('Removed rest ritual.');
  return true;
}

function resetRestActivitiesToDefault() {
  if (!ensureWritable()) return false;
  settingsUi.editingRestId = null;
  storage.mutateConfig(() => {
    state.config.restActivities = null;
    const nextIdx = resolveRestSelectionIdx();
    state.local.lastRestIdx = nextIdx;
    setTimerSelectedRestIdx(nextIdx);
  }, { local: true, immediate: true });
  renderRestView();
  renderSettingsModal();
  showToast('Rest rituals linked to active voice default.');
  return true;
}

function mutateFrictionRules(updater, toastMsg) {
  if (!ensureWritable()) return false;
  storage.mutateConfig(() => {
    const base = cloneFrictionRules(getFrictionRules(state));
    const next = updater(base);
    state.config.frictionRules = sanitizeFrictionRules(next);
  }, { immediate: true });
  renderGuardrails();
  renderSettingsModal();
  invalidateViews(['plan', 'insights']);
  if (toastMsg) showToast(toastMsg);
  return true;
}

function addCueItemFromSettings() {
  const inp = byId('settings-cue-add-input');
  const text = inp.value.trim().slice(0, 96);
  if (!text) { showToast('Enter a checklist cue first.'); inp.focus(); return; }
  if (getFrictionRules(state).length >= MAX_FRICTION_RULES) { showToast(`Limit of ${MAX_FRICTION_RULES} cues reached.`); return; }
  if (mutateFrictionRules((list) => [...list, { id: makeId('cue'), text }], 'Added checklist item.')) inp.value = '';
}

function saveCueEdit(id) {
  const listEl = byId('settings-cues-list');
  const inp = listEl.querySelector(`[data-cue-input="${id}"]`);
  const nextText = inp ? inp.value.trim().slice(0, 96) : '';
  settingsUi.editingRuleId = null;
  if (!nextText) {
    renderSettingsModal();
    listEl.querySelector(`[data-cue-edit="${id}"]`)?.focus();
    showToast('Checklist text cannot be empty.');
    return;
  }
  if (!mutateFrictionRules((list) => list.map((r) => (r.id === id ? { ...r, text: nextText } : r)), 'Updated checklist item.')) {
    renderSettingsModal();
  }
  listEl.querySelector(`[data-cue-edit="${id}"]`)?.focus();
}

function deleteFrictionRule(id) {
  if (!ensureWritable()) return false;
  if (getFrictionRules(state).length <= 1) return false;
  const todayKey = getActiveDateKey();
  const next = cloneFrictionRules(getFrictionRules(state)).filter((r) => r.id !== id);
  const orphanKeys = findTodayOrphanFrictionKeys(todayKey, new Set(next.map((r) => r.id)));
  storage.mutateConfig(() => {
    state.config.frictionRules = sanitizeFrictionRules(next);
    orphanKeys.forEach((k) => { delete state.days[todayKey].friction[k]; });
  }, { dayKey: orphanKeys.length > 0 ? todayKey : null, immediate: true });
  renderGuardrails();
  renderSettingsModal();
  invalidateViews(['plan', 'insights']);
  showToast('Removed checklist item.');
  return true;
}

function applyFrictionPreset(preset) {
  if (!ensureWritable()) return false;
  settingsUi.editingRuleId = null;
  const linkToVoice = preset === 'default' || preset === state.config.voice;
  const nextRules = linkToVoice
    ? null
    : cloneFrictionRules(preset === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const effectiveRules = nextRules || (state.config.voice === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const todayKey = getActiveDateKey();
  const orphanKeys = findTodayOrphanFrictionKeys(todayKey, new Set(effectiveRules.map((r) => r.id)));
  storage.mutateConfig(() => {
    state.config.frictionRules = nextRules;
    orphanKeys.forEach((k) => { delete state.days[todayKey].friction[k]; });
  }, { dayKey: orphanKeys.length > 0 ? todayKey : null, immediate: true });
  renderGuardrails();
  renderSettingsModal();
  invalidateViews(['plan', 'insights']);
  const msg = preset === 'default'
    ? 'Checklist linked to active voice default.'
    : (preset === 'direct' ? 'Loaded Bed-Rule Guardrails (7).' : 'Loaded Calm Workspace Cues (7).');
  showToast(msg);
  return true;
}

function openDataModal(openPaste = false) {
  dataUi.pasteOpen = Boolean(openPaste) && storage.getMode() !== 'readonly';
  byId('input-paste-backup').value = '';
  openModal('data-modal', dataUi.pasteOpen ? '#input-paste-backup' : '#btn-export', renderDataModal);
  if (storage.getMode() === 'idb' && !noteRepo.isIndexHydrated()) {
    void noteRepo.ensureIndex();
  }
}

function toggleDataPasteDrawer(forceState = null) {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return false;
  const next = typeof forceState === 'boolean' ? forceState : !dataUi.pasteOpen;
  dataUi.pasteOpen = next;
  if (next) byId('input-paste-backup').value = '';
  renderDataModal();
  if (next) byId('input-paste-backup')?.focus();
  else if (!byId('data-modal').hidden) byId('btn-paste-json')?.focus();
  return next;
}

function triggerBackupImportFile() {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return;
  byId('input-import-file').click();
}

function buildCsvExport(s) {
  const rows = [[
    'date', 'time', 'goal', 'kind', 'domain', 'intent', 'minutes',
    'posture', 'source', 'rating_1to5', 'day_blocks', 'day_floor', 'day_floor_unit',
    'day_minutes', 'nap_free', 'recovery_wins', 'day_headline'
  ]];
  const dayKeys = Object.keys(s.days).filter((k) => isValidIsoDate(k)).sort();
  for (const k of dayKeys) {
    const d = s.days[k];
    if (!d) continue;
    const sum = getDaySummary(d);
    const rhythm = resolveDayRhythm(s, k, d);
    const base = [
      sum.blocks,
      rhythm.floor,
      rhythm.unit,
      sum.focusMinutes,
      d.napFree === false ? 'no' : 'yes',
      sum.recoveryWins,
      d.headline || ''
    ];
    const blocks = getInscribedFocusBlocks(d)
      .sort((a, b) => ((a.startAt || a.endAt || 0) - (b.startAt || b.endAt || 0)));
    if (blocks.length === 0) {
      if (isDayEngaged(d)) rows.push([k, '', '', '', '', '', '', '', '', '', ...base]);
    } else {
      for (const blk of blocks) {
        const labels = resolveBlockLabels(blk, s);
        rows.push([
          k,
          formatTimeFromTs(blk.startAt || blk.endAt),
          labels.goalName,
          labels.goalKind,
          labels.domainName,
          blk.intent || '',
          blk.actualMin || 0,
          blk.posture || 'seated',
          blk.source || 'timer',
          blk.rating ?? '',
          ...base
        ]);
      }
    }
  }
  return { csv: rows.map((r) => r.map(formatCsvCell).join(',')).join('\n'), count: rows.length - 1 };
}

async function exportCsv() {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — CSV export cancelled.');
    return false;
  }
  const { csv, count } = buildCsvExport(state);
  const fname = `ekagrapatta-v${APP_VERSION}-sessions-${localDateKey()}.csv`;
  downloadFile(fname, csv, 'text/csv;charset=utf-8');
  showToast(`Exported CSV (${count} ${count === 1 ? 'row' : 'rows'}).`);
  return true;
}

function recordBackupTimestamp(ts = Date.now()) {
  if (storage.getMode() === 'readonly') return false;
  const cleanTs = clampInt(ts, 0, Number.MAX_SAFE_INTEGER, Date.now());
  storage.mutateLocal(() => { state.local.lastBackupAt = cleanTs; });
  renderDataModal();
  return true;
}

function buildBackupPayload(s = state, snapTs = Date.now(), notesMap = null) {
  const src = s;
  const days = {};
  for (const [k, d] of Object.entries(src.days || {})) {
    if (isValidIsoDate(k) && d) days[k] = extractDay(k, d);
  }
  const calendar = {};
  for (const [id, evt] of Object.entries(src.calendar || {})) {
    if (evt && evt.id) calendar[id] = cloneCalendarEvent(evt);
  }
  const resolvedNotes = notesMap !== null
    ? sanitizeNotes(notesMap)
    : (src === state
        ? sanitizeNotes(Object.fromEntries(noteRepo.listKeys().map((k) => [k, noteRepo.getCached(k)]).filter(([, r]) => r)))
        : {});
  const { key: _cfgKey, ...cleanConfig } = extractMetaConfig(src);
  const { key: _wsKey, ...cleanWorkspace } = extractMetaWorkspace(src);
  return {
    app: 'ekagrapatta',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: snapTs,
    meta: {
      config: cleanConfig,
      workspace: cleanWorkspace
    },
    goals: cloneGoals(src.goals),
    days,
    calendar,
    notes: resolvedNotes
  };
}

async function exportBackup() {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — JSON backup cancelled.');
    return false;
  }
  let allNotes;
  try {
    allNotes = await noteRepo.exportAll();
  } catch (_err) {
    showToast('Could not read notes — JSON backup cancelled.');
    return false;
  }
  const snapTs = Date.now();
  recordBackupTimestamp(snapTs);
  const payload = buildBackupPayload(state, snapTs, allNotes);
  downloadFile(`ekagrapatta-v${APP_VERSION}-backup-${localDateKey()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  showToast('Backup JSON exported (includes Goals, Settings, Days, Calendar & Notes).');
  return true;
}

async function copyBackupJson() {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — JSON copy cancelled.');
    return false;
  }
  let allNotes;
  try {
    allNotes = await noteRepo.exportAll();
  } catch (_err) {
    showToast('Could not read notes — JSON copy cancelled.');
    return false;
  }
  const snapTs = Date.now();
  const payload = buildBackupPayload(state, snapTs, allNotes);
  const ok = await copyTextToClipboard(JSON.stringify(payload));
  if (ok) recordBackupTimestamp(snapTs);
  showToast(ok ? 'Copied full JSON backup to clipboard.' : 'Clipboard blocked — use Export JSON instead.');
  return ok;
}

function hasEkagraBackupSignature(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const m = parsed.meta;
  return parsed.app === 'ekagrapatta'
    && parsed.schemaVersion === SCHEMA_VERSION
    && Boolean(m && typeof m === 'object' && !Array.isArray(m))
    && Boolean(m.config && typeof m.config === 'object' && !Array.isArray(m.config))
    && Boolean(m.workspace && typeof m.workspace === 'object' && !Array.isArray(m.workspace))
    && Array.isArray(parsed.goals)
    && Boolean(parsed.days && typeof parsed.days === 'object' && !Array.isArray(parsed.days));
}

async function applyBackupJsonText(rawText) {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return false;
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    showToast('Paste a JSON backup first.');
    return false;
  }
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (_err) {
    showToast('Invalid JSON backup payload.');
    return false;
  }
  if (!hasEkagraBackupSignature(parsed)) {
    showToast('Not a valid Ekagra Patta v5 backup JSON.');
    return false;
  }
  const nextState = sanitizeState({
    config: parsed.meta.config,
    workspace: parsed.meta.workspace,
    local: extractMetaLocal(state),
    device: extractDevicePrefs(state),
    goals: parsed.goals,
    days: parsed.days,
    calendar: parsed.calendar || {}
  });
  const nextNotes = sanitizeNotes(parsed.notes || {});
  const goalCount = nextState.goals.length;
  const dayCount = Object.keys(nextState.days).length;
  const calCount = Object.keys(nextState.calendar || {}).length;
  const noteCount = Object.values(nextNotes).filter((n) => n && n.body.trim()).length;
  const ok = window.confirm(
    `Replace all current data with this backup?\n\n`
    + `• ${goalCount} Goal/Track ${goalCount === 1 ? 'item' : 'items'}\n`
    + `• ${dayCount} logged ${dayCount === 1 ? 'day' : 'days'}\n`
    + (calCount > 0 ? `• ${calCount} calendar ${calCount === 1 ? 'event' : 'events'}\n` : '')
    + `• ${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`
  );
  if (!ok) return false;

  MODAL_IDS.forEach((id) => closeModal(id, { skipFlush: true, skipNavSync: true }));
  const committed = await storage.replaceAll(nextState, nextNotes);
  const storageMode = storage.getMode();
  if (storageMode === 'readonly') {
    syncAppNav('pop-if-match');
    return false;
  }
  resetEphemeralUiForBackup();
  clearLiveTimer();
  checkMidnightRollover();
  resetTimer({ resetPhase: true, statusMsg: getVoiceCopy(state.config.voice).timerInit });
  renderAll();
  syncAppNav('pop-if-match');
  if (storageMode === 'idb') {
    showToast(committed
      ? 'Backup imported into IndexedDB.'
      : 'Backup loaded in memory — IndexedDB commit failed (retry queued).');
  } else {
    showToast('Backup imported into session memory (IndexedDB unavailable).');
  }
  return committed;
}

function importBackup(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => { showToast('Could not read the selected backup file.'); };
  reader.onload = () => { void applyBackupJsonText(String(reader.result || '')); };
  reader.readAsText(file);
}
