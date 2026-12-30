/* =========================================================================
 * 6B. SETTINGS, FLOOR RHYTHM, SEASONS, DAYLINE & BACKUP / EXPORT ACTIONS
 * ========================================================================= */
import {
  APP_VERSION, CALM_FRICTION_RULES, DAY_MODES, DAY_MODE_CYCLE, DAY_RHYTHM_PRESETS,
  DEFAULT_FLOOR_MODES, DEFAULT_FLOOR_OFFSETS, DEFAULT_RHYTHM_WEEK, DESIGN_CRAFT_KEYS,
  DIRECT_FRICTION_RULES, MAX_DAY_CUTOFF_MIN, MAX_DAY_END_MIN, MAX_FRICTION_RULES,
  MAX_REST_ACTIVITIES, MAX_RHYTHM_SEASONS, SCHEMA_VERSION, TEXT_SCALES, WEEKDAYS, getVoiceCopy
} from './01-constants';
import {
  clampInt, convertFloorValue, dateKeyOffset, formatCsvCell, formatDayWindowSpan,
  formatTimeFromTs, isOneOf, isRecord, isValidIsoDate, makeId, typedEntries, typedKeys, typedValues
} from './02a-utils-pure';
import { byId, byIdOrNull, byInput, byTextArea, copyTextToClipboard, downloadFile } from './02b-dom';
import {
  cloneCalendarEvent, cloneFrictionRules, cloneGoals, cloneRestActivities, cloneRhythmProfile,
  getDesignCraft, getFrictionRules, getRailModules, getRestActivities, hasAnyRailModule,
  isRailExpanded, sanitizeDayCutoff, sanitizeDayWindow, sanitizeFloorUnit, sanitizeFrictionRules,
  sanitizeModeCalc, sanitizeNotes, sanitizeRailState, sanitizeRestActivities,
  sanitizeRhythmProfile, sanitizeRhythmSeasons, sanitizeState, sanitizeTextScale
} from './03-schema';
import { resolveBlockLabels, state } from './03a-store';
import { resetCalendarCaches } from './03b-calendar';
import { computeScheduledModeFloor, getDaySummary, getInscribedFocusBlocks, resetSelectorCaches, resolveDayRhythm } from './03c-selectors';
import { isDayEngaged, resetAnalyticsCaches } from './04-analytics';
import {
  createStorageScope, extractDay, extractDevicePrefs, extractMetaConfig, extractMetaLocal,
  extractMetaWorkspace, normalizeProfileId, readProfileRegistry, registerProfileEntry,
  removeProfileEntry, renameProfileEntry, setActiveProfileId, storageScope
} from './05a-storage-idb';
import { noteRepo, storage } from './05c-storage-engine';
import {
  focusUi,
  checkMidnightRollover, dataUi, getActiveDateKey, getSeasonDraftProfile, planUi,
  resetEphemeralUiForBackup, settingsUi, showToast, syncAppNav
} from './06-runtime';
import { clearLiveTimer, detachTimerForProfileSwitch, getTimer, resetTimer, resolveRestSelectionIdx, setTimerSelectedRestIdx, syncActiveFocusContext, syncOrRestoreTimerAfterHydrate } from './07-timer';
import { resetDaylinePulseCache } from './08a-dayline';
import { renderGuardrails, renderRestView, renderStageChrome, resetFocusRenderCache } from './08b-render-focus';
import { renderDataModal, renderSettingsModal } from './09b-render-modals';
import { resetInsightsChartCache } from './11a-insights-charts';
import { resetPlanViewCaches } from './11c-render-plan-views';
import { applyDesignCraft, applyThemeSurface, invalidateViews, renderAll, runViewTransition, syncFocusIfActive } from './12-render-shell';
import { MODAL_IDS, clearLastFocusedModalTrigger, clearPendingDayHeadline, clearPendingRemoteSync, closeModal, ensureWritable, flushPendingDayHeadline, openModal } from './13a-actions-focus';
import type {
  AppProfileContainer,
  AppVoice,
  BackupPayloadV6,
  CalendarMap,
  DayMode,
  DeepReadonly,
  DesignCraft,
  FloorUnit,
  FrictionRule,
  IsoDateKey,
  ModeCalcType,
  NotesMap,
  PersistedDaysMap,
  RailModules,
  RailState,
  ReadonlyRhythmProfile,
  ReadonlyWorkspaceState,
  RestActivity,
  RestActivityId,
  RhythmProfile,
  RhythmSeason,
  RuleId,
  SeasonId,
  SettingsUi,
  TextScale,
  WeekdayKey
} from './types/index';

export interface SetDayRhythmOptions {
  dayStartMin?: number | null;
  dayEndMin?: number | null;
  dayCutoffMin?: number | null;
}

export function openSettingsModal(tab: SettingsUi['tab'] = 'prefs', focusSelector: string | null = null): void {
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
    if (settingsUi.ritualsOpen) byIdOrNull('settings-rituals-panel')?.scrollIntoView?.({ block: 'nearest' });
    else if (settingsUi.seasonsOpen) byIdOrNull('btn-toggle-settings-seasons')?.scrollIntoView?.({ block: 'nearest' });
    else if (focusSelector === '#settings-day-start') byIdOrNull('settings-day-rhythm-panel')?.scrollIntoView?.({ block: 'nearest' });
    else if (focusSelector === '#btn-floor-unit-blocks') byIdOrNull('settings-floor-rhythm-panel')?.scrollIntoView?.({ block: 'nearest' });
  });
}

export function setSettingsTab(nextTab: SettingsUi['tab']): boolean {
  const clean: SettingsUi['tab'] = nextTab === 'guide' ? 'guide' : 'prefs';
  settingsUi.tab = clean;
  settingsUi.editingRuleId = null;
  settingsUi.editingRestId = null;
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  renderSettingsModal();
  syncAppNav('replace');
  return true;
}

function findTodayOrphanFrictionKeys(todayKey: IsoDateKey, validIds: ReadonlySet<RuleId>): RuleId[] {
  const fric = state.days[todayKey]?.friction;
  if (!fric) return [];
  return typedKeys(fric).filter((k) => !validIds.has(k));
}

export function setAppVoice(nextVoice: AppVoice): void {
  const v: AppVoice = nextVoice === 'direct' ? 'direct' : 'calm';
  if (state.config.voice === v) return;
  if (!ensureWritable()) return;
  storage.mutateConfig((draft) => { draft.config.voice = v; }, { immediate: true });
  renderAll();
  showToast(`Voice switched to ${v === 'direct' ? 'Direct' : 'Calm'}.`);
}

export function setRailState(nextState: RailState): void {
  const rs = sanitizeRailState(nextState);
  if (state.device.railState === rs) return;
  if (!ensureWritable()) return;
  storage.mutateDevice((draft) => { draft.device.railState = rs; });
  syncFocusIfActive(renderGuardrails);
  renderSettingsModal();
}

export function toggleRailExpanded(): void {
  if (!hasAnyRailModule(state)) return;
  if (!ensureWritable()) return;
  const next: RailState = isRailExpanded(state) ? 'collapsed' : 'open';
  storage.mutateDevice((draft) => { draft.device.railState = next; });
  runViewTransition(() => {
    syncFocusIfActive(renderGuardrails);
    renderSettingsModal();
  }, 'layout');
}

export function setRailModule(modKey: keyof RailModules, enabled: boolean): void {
  if (modKey !== 'posture' && modKey !== 'cues' && modKey !== 'sleep') return;
  if (!ensureWritable()) { renderSettingsModal(); return; }
  const next = Boolean(enabled);
  const cur = getRailModules(state);
  if (cur[modKey] === next) return;
  storage.mutateDevice((draft) => { draft.device.railModules = { ...cur, [modKey]: next }; });
  if (modKey === 'cues' && !next) {
    settingsUi.cuesOpen = false;
    settingsUi.editingRuleId = null;
  }
  byId('ins-qual-sub').textContent = getVoiceCopy(state.config.voice).insQualSub(getRailModules(state));
  invalidateViews(['focus', 'insights']);
  renderSettingsModal();
}

export function setRestRatingPrompt(enabled: boolean): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const next = Boolean(enabled);
  if (state.config.restRatingPrompt === next) return false;
  storage.mutateConfig((draft) => { draft.config.restRatingPrompt = next; }, { immediate: true });
  syncFocusIfActive(renderRestView);
  renderSettingsModal();
  return true;
}

function convertRhythmProfileUnit(prof: ReadonlyRhythmProfile, fromUnit: FloorUnit, toUnit: FloorUnit, focusMin: number): RhythmProfile {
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

function switchProfileModeCalc(prof: ReadonlyRhythmProfile, unit: FloorUnit, nextCalc: ModeCalcType): RhythmProfile {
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

function stepProfileModeValue(prof: ReadonlyRhythmProfile, unit: FloorUnit, modeKey: DayMode, delta: number): RhythmProfile | null {
  if (!isOneOf(DAY_MODES, modeKey)) return null;
  const u = sanitizeFloorUnit(unit);
  const copy = cloneRhythmProfile(prof);
  const isRelOffset = copy.modeCalc === 'relative' && (modeKey === 'light' || modeKey === 'sprint');
  if (isRelOffset && (modeKey === 'light' || modeKey === 'sprint')) {
    const prev = copy.offsets[modeKey];
    copy.offsets[modeKey] = prev + Number(delta || 0);
    const next = sanitizeRhythmProfile(copy, u, copy.week === null);
    return next.offsets[modeKey] === prev ? null : next;
  }
  const prev = copy.modes[modeKey];
  copy.modes[modeKey] = prev + Number(delta || 0);
  const next = sanitizeRhythmProfile(copy, u, copy.week === null);
  return next.modes[modeKey] === prev ? null : next;
}

export function setFloorUnit(nextUnit: FloorUnit): boolean {
  const clean = sanitizeFloorUnit(nextUnit);
  if (sanitizeFloorUnit(state.config.floorUnit) === clean) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const converted = sanitizeRhythmProfile(
    convertRhythmProfileUnit(state.config.defaultRhythm, state.config.floorUnit, clean, state.config.focusMin),
    clean, false
  );
  storage.mutateConfig((draft) => {
    draft.config.floorUnit = clean;
    draft.config.defaultRhythm = converted;
  }, { immediate: true });
  invalidateViews(['all']);
  showToast(`Floor unit switched to ${clean === 'minutes' ? 'Minutes' : 'Blocks'}.`);
  return true;
}

export function setFloorModeCalc(nextCalc: ModeCalcType): boolean {
  const clean = sanitizeModeCalc(nextCalc);
  if (sanitizeModeCalc(state.config.defaultRhythm?.modeCalc) === clean) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const nextProf = sanitizeRhythmProfile(
    switchProfileModeCalc(state.config.defaultRhythm, state.config.floorUnit, clean),
    state.config.floorUnit, false
  );
  storage.mutateConfig((draft) => { draft.config.defaultRhythm = nextProf; }, { immediate: true });
  invalidateViews(['all']);
  return true;
}

export function stepDefaultFloorMode(modeKey: DayMode, delta: number): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const stepped = stepProfileModeValue(state.config.defaultRhythm, state.config.floorUnit, modeKey, delta);
  if (!stepped) return false;
  const nextProf = sanitizeRhythmProfile(stepped, state.config.floorUnit, false);
  storage.mutateConfig((draft) => { draft.config.defaultRhythm = nextProf; }, { immediate: true });
  invalidateViews(['all']);
  return true;
}

export function cycleDefaultWeekdayMode(dowKey: WeekdayKey): boolean {
  const match = WEEKDAYS.find((w) => w.key === dowKey);
  if (!match) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const cur = state.config.defaultRhythm?.week?.[match.key] || 'standard';
  const nextMode = DAY_MODE_CYCLE[(DAY_MODE_CYCLE.indexOf(cur) + 1) % DAY_MODE_CYCLE.length] || 'standard';
  storage.mutateConfig((draft) => {
    draft.config.defaultRhythm = sanitizeRhythmProfile({
      ...draft.config.defaultRhythm,
      week: { ...(draft.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK), [match.key]: nextMode }
    }, draft.config.floorUnit, false);
  }, { immediate: true });
  invalidateViews(['all']);
  return true;
}

export function resetDefaultWeekRhythm(): boolean {
  if (!ensureWritable()) return false;
  storage.mutateConfig((draft) => {
    draft.config.defaultRhythm = sanitizeRhythmProfile({
      ...draft.config.defaultRhythm,
      week: { ...DEFAULT_RHYTHM_WEEK }
    }, draft.config.floorUnit, false);
  }, { immediate: true });
  invalidateViews(['all']);
  showToast('Weekly rhythm reset to Standard for all days.');
  return true;
}

function loadSeasonDraftFromProfile(unit: FloorUnit, prof: ReadonlyRhythmProfile | null | undefined): void {
  settingsUi.seasonDraftUnit = sanitizeFloorUnit(unit);
  settingsUi.seasonDraftModeCalc = sanitizeModeCalc(prof?.modeCalc);
  settingsUi.seasonDraftModes = { ...(prof?.modes || DEFAULT_FLOOR_MODES[settingsUi.seasonDraftUnit]) };
  settingsUi.seasonDraftOffsets = { ...(prof?.offsets || DEFAULT_FLOOR_OFFSETS[settingsUi.seasonDraftUnit]) };
  settingsUi.seasonDraftCustomWeek = Boolean(prof?.week);
  settingsUi.seasonDraftWeek = prof?.week ? { ...prof.week } : { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) };
}

export function openRhythmSeasonForm(editId: SeasonId | null = null): boolean {
  if (!ensureWritable()) return false;
  const existing = editId ? ((state.config.seasons || []).find((sn) => sn.id === editId) || null) : null;
  if (editId && !existing) return false;
  if (!existing && (state.config.seasons || []).length >= MAX_RHYTHM_SEASONS) {
    showToast(`Limit of ${MAX_RHYTHM_SEASONS} rhythm seasons reached.`);
    return false;
  }
  settingsUi.seasonsOpen = true;
  settingsUi.seasonFormOpen = true;
  if (existing) {
    settingsUi.editingSeasonId = existing.id;
    byInput('season-name-input').value = existing.name;
    byInput('season-start-input').value = existing.startDate;
    byInput('season-end-input').value = existing.endDate;
    byInput('season-note-input').value = existing.note || '';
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
    byInput('season-name-input').value = '';
    byInput('season-start-input').value = defaultStart;
    byInput('season-end-input').value = dateKeyOffset(defaultStart, 29);
    byInput('season-note-input').value = '';
    loadSeasonDraftFromProfile(state.config.floorUnit, { ...state.config.defaultRhythm, week: null });
  }
  renderSettingsModal();
  byIdOrNull('season-name-input')?.focus();
  return true;
}

export function cloneCurrentRhythmIntoSeasonForm(): boolean {
  if (!ensureWritable()) return false;
  loadSeasonDraftFromProfile(state.config.floorUnit, {
    ...state.config.defaultRhythm,
    week: settingsUi.seasonDraftCustomWeek ? state.config.defaultRhythm.week : null
  });
  renderSettingsModal();
  showToast('Pre-filled season floors from your current rhythm.');
  return true;
}

export function closeRhythmSeasonForm(): void {
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  renderSettingsModal();
}

export function setSeasonDraftUnit(nextUnit: FloorUnit): boolean {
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

export function setSeasonDraftModeCalc(nextCalc: ModeCalcType): boolean {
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

export function stepSeasonDraftMode(modeKey: DayMode, delta: number): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const nextProf = stepProfileModeValue(getSeasonDraftProfile(), settingsUi.seasonDraftUnit, modeKey, delta);
  if (!nextProf) return false;
  settingsUi.seasonDraftModes = { ...nextProf.modes };
  settingsUi.seasonDraftOffsets = { ...nextProf.offsets };
  renderSettingsModal();
  return true;
}

export function setSeasonDraftCustomWeek(enabled: boolean): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  settingsUi.seasonDraftCustomWeek = Boolean(enabled);
  if (settingsUi.seasonDraftCustomWeek && !settingsUi.seasonDraftWeek) {
    settingsUi.seasonDraftWeek = { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) };
  }
  renderSettingsModal();
  return true;
}

export function cycleSeasonDraftWeekday(dowKey: WeekdayKey): boolean {
  const match = WEEKDAYS.find((w) => w.key === dowKey);
  if (!match) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const wk = settingsUi.seasonDraftWeek || { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) };
  const cur = wk[match.key] || 'standard';
  wk[match.key] = DAY_MODE_CYCLE[(DAY_MODE_CYCLE.indexOf(cur) + 1) % DAY_MODE_CYCLE.length] || 'standard';
  settingsUi.seasonDraftWeek = wk;
  renderSettingsModal();
  return true;
}

export function saveRhythmSeason(): boolean {
  if (!ensureWritable()) return false;
  const name = byInput('season-name-input').value.trim().slice(0, 48);
  const startDate = byInput('season-start-input').value;
  const endDate = byInput('season-end-input').value;
  const note = byInput('season-note-input').value.trim().slice(0, 160);
  if (!name) {
    showToast('Enter a season name.');
    byId('season-name-input').focus();
    return false;
  }
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    showToast('Choose valid start and end dates.');
    return false;
  }
  if (endDate < startDate) {
    showToast('End date must be on or after start date.');
    byId('season-end-input').focus();
    return false;
  }

  const editId = settingsUi.editingSeasonId;
  const others = (state.config.seasons || []).filter((sn) => sn.id !== editId);
  const conflict = others.find((sn) => startDate <= sn.endDate && endDate >= sn.startDate);
  if (conflict) {
    showToast(`Dates overlap with season "${conflict.name}" (${conflict.startDate}–${conflict.endDate}).`);
    return false;
  }
  const unit = sanitizeFloorUnit(settingsUi.seasonDraftUnit);
  const prof = getSeasonDraftProfile(unit);
  const rec: RhythmSeason = { id: editId || makeId('sea'), name, startDate, endDate, unit, ...prof, note };
  const nextList = sanitizeRhythmSeasons([...others, rec], state.config.floorUnit);
  if (!storage.mutateConfig((draft) => { draft.config.seasons = nextList; }, { immediate: true })) return false;
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  invalidateViews(['all']);
  showToast(editId ? `Updated season "${name}".` : `Added rhythm season "${name}".`);
  return true;
}

export function deleteRhythmSeason(id: SeasonId): boolean {
  if (!ensureWritable()) return false;
  const existing = (state.config.seasons || []).find((sn) => sn.id === id);
  if (!existing) return false;
  if (!storage.mutateConfig((draft) => {
    draft.config.seasons = (draft.config.seasons || []).filter((sn) => sn.id !== id);
  }, { immediate: true })) return false;
  if (settingsUi.editingSeasonId === id) {
    settingsUi.seasonFormOpen = false;
    settingsUi.editingSeasonId = null;
  }
  invalidateViews(['all']);
  showToast(`Removed season "${existing.name}".`);
  return true;
}

export function setDayRhythm(opts: SetDayRhythmOptions = {}): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const curCut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const curWin = sanitizeDayWindow(state.config.dayWindow, curCut);
  const hasStart = opts.dayStartMin !== undefined && opts.dayStartMin !== null;
  const hasEnd = opts.dayEndMin !== undefined && opts.dayEndMin !== null;
  const hasCut = opts.dayCutoffMin !== undefined && opts.dayCutoffMin !== null;

  let nextCut = hasCut ? sanitizeDayCutoff(opts.dayCutoffMin) : curCut;
  const rawStart = hasStart ? clampInt(opts.dayStartMin, 0, 1380, curWin.dayStartMin) : curWin.dayStartMin;
  let rawEnd = hasEnd ? clampInt(opts.dayEndMin, 60, MAX_DAY_END_MIN, curWin.dayEndMin) : curWin.dayEndMin;

  if (hasEnd && rawEnd <= rawStart && rawEnd <= MAX_DAY_CUTOFF_MIN) rawEnd += 1440;
  if (!hasCut && rawEnd > 1440) {
    const minCut = rawEnd - 1440;
    const bufferedCut = Math.min(MAX_DAY_CUTOFF_MIN, minCut + 120);
    const targetCut = Math.max(minCut, Math.min(rawStart, bufferedCut));
    if (nextCut < targetCut) nextCut = sanitizeDayCutoff(targetCut);
  }
  if (!hasCut && hasStart && rawStart < nextCut) nextCut = sanitizeDayCutoff(rawStart);
  const nextWin = sanitizeDayWindow({ dayStartMin: rawStart, dayEndMin: rawEnd }, nextCut);

  if (nextCut === curCut && nextWin.dayStartMin === curWin.dayStartMin && nextWin.dayEndMin === curWin.dayEndMin) {
    renderSettingsModal();
    return false;
  }
  storage.mutateConfig((draft) => {
    draft.config.dayCutoffMin = nextCut;
    draft.config.dayWindow = nextWin;
  }, { immediate: true });
  planUi.studioPadBeforeMin = 0;
  planUi.studioPadAfterMin = 0;
  if (!checkMidnightRollover()) invalidateViews(['all']);
  return true;
}

export function applyDayRhythmPreset(presetId: string): boolean {
  const preset = DAY_RHYTHM_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  const ok = setDayRhythm({ dayStartMin: preset.dayStartMin, dayEndMin: preset.dayEndMin, dayCutoffMin: preset.dayCutoffMin });
  if (ok) showToast(`Dayline set to ${preset.label} (${formatDayWindowSpan(preset.dayStartMin, preset.dayEndMin)}).`);
  return ok;
}

export function setTextScale(nextScale: TextScale | number): boolean {
  const clean = sanitizeTextScale(nextScale);
  if (sanitizeTextScale(state.device.textScale) === clean) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  storage.mutateDevice((draft) => { draft.device.textScale = clean; });
  applyThemeSurface(state.device.theme, state.device.grayscale, state.device.textScale);
  renderSettingsModal();
  return true;
}

export function stepTextScale(delta: number): boolean {
  const cur = sanitizeTextScale(state.device.textScale);
  const idx = TEXT_SCALES.indexOf(cur);
  const nextIdx = clampInt(idx + delta, 0, TEXT_SCALES.length - 1, idx);
  return setTextScale(TEXT_SCALES[nextIdx] ?? 100);
}

export function setDesignCraft(key: keyof DesignCraft, enabled: boolean): boolean {
  if (!isOneOf(DESIGN_CRAFT_KEYS, key)) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const next = Boolean(enabled);
  const cur = getDesignCraft(state);
  if (cur[key] === next) return false;
  storage.mutateDevice((draft) => { draft.device.designCraft = { ...cur, [key]: next }; });
  applyDesignCraft();
  syncActiveFocusContext(false);
  syncFocusIfActive(() => { renderStageChrome(); renderRestView(); });
  renderSettingsModal();
  return true;
}

export function swapListItem<T extends { id: string }>(list: readonly T[], id: string, dir: number): T[] {
  const i = list.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list.slice();
  const copy = list.slice();
  const itemI = copy[i];
  const itemJ = copy[j];
  if (itemI && itemJ) { copy[i] = itemJ; copy[j] = itemI; }
  return copy;
}

export function toggleSettingsAccordion(section: 'rituals' | 'cues' | 'seasons'): boolean {
  if (section === 'rituals') {
    settingsUi.ritualsOpen = !settingsUi.ritualsOpen;
    if (!settingsUi.ritualsOpen) settingsUi.editingRestId = null;
  } else if (section === 'cues') {
    if (!getRailModules(state).cues) return false;
    settingsUi.cuesOpen = !settingsUi.cuesOpen;
    if (!settingsUi.cuesOpen) settingsUi.editingRuleId = null;
  } else if (section === 'seasons') {
    settingsUi.seasonsOpen = !settingsUi.seasonsOpen;
    if (!settingsUi.seasonsOpen) { settingsUi.seasonFormOpen = false; settingsUi.editingSeasonId = null; }
  } else return false;
  renderSettingsModal();
  return true;
}

export function startSettingsRowEdit(
  edit: { uiKey: 'editingRuleId'; id: RuleId } | { uiKey: 'editingRestId'; id: RestActivityId },
  listId: string,
  inputAttr: string
): void {
  if (edit.uiKey === 'editingRuleId') settingsUi.editingRuleId = edit.id;
  else settingsUi.editingRestId = edit.id;
  renderSettingsModal();
  const inp = byId(listId).querySelector<HTMLInputElement>(`[${inputAttr}="${edit.id}"]`);
  if (inp) { inp.focus(); inp.select(); }
}

export function cancelSettingsRowEdit(uiKey: 'editingRuleId' | 'editingRestId', id: RuleId | RestActivityId, listId: string, editAttr: string): void {
  settingsUi[uiKey] = null;
  renderSettingsModal();
  byId(listId).querySelector<HTMLElement>(`[${editAttr}="${id}"]`)?.focus();
}

export function deleteSettingsRowAndFocus<Id extends string, T extends { id: Id }>(
  id: Id, getListFn: () => readonly T[], deleteFn: (targetId: Id) => boolean,
  listId: string, editAttr: string, fallbackId: string
): void {
  const delIdx = getListFn().findIndex((r) => r.id === id);
  if (!deleteFn(id)) return;
  const next = getListFn();
  const row = next[Math.min(Math.max(0, delIdx), next.length - 1)];
  (row ? byId(listId).querySelector<HTMLElement>(`[${editAttr}="${row.id}"]`) : byIdOrNull(fallbackId))?.focus();
}

export function focusMovedRowControl(listId: string, moveAttr: string, dirAttr: string, editAttr: string, id: string, dir: number): void {
  const listEl = byId(listId);
  const sameBtn = listEl.querySelector<HTMLButtonElement>(`[${moveAttr}="${id}"][${dirAttr}="${dir}"]`);
  const oppBtn = listEl.querySelector<HTMLButtonElement>(`[${moveAttr}="${id}"][${dirAttr}="${-dir}"]`);
  const tgt = (sameBtn && !sameBtn.disabled) ? sameBtn : ((oppBtn && !oppBtn.disabled) ? oppBtn : null);
  (tgt || listEl.querySelector<HTMLElement>(`[${editAttr}="${id}"]`))?.focus();
}

function commitRestActivitiesUpdate(nextActivities: RestActivity[] | null, preferredActiveId: RestActivityId | null, toastMsg?: string): boolean {
  const res = storage.mutateConfigWith((draft) => {
    draft.config.restActivities = nextActivities;
    const nextIdx = resolveRestSelectionIdx(preferredActiveId, draft);
    draft.local.lastRestIdx = nextIdx;
    return nextIdx;
  }, { local: true, immediate: true });
  if (!res.mutated) return false;
  setTimerSelectedRestIdx(res.value);
  if (getRestActivities(state).length <= 1) focusUi.restListOpen = false;
  syncFocusIfActive(renderRestView);
  renderSettingsModal();
  if (toastMsg) showToast(toastMsg);
  return true;
}

export function mutateRestActivities(updater: (list: RestActivity[]) => RestActivity[], toastMsg?: string): boolean {
  if (!ensureWritable()) return false;
  const curList = getRestActivities(state);
  const activeId = curList[clampInt(getTimer().selectedRestIdx, 0, Math.max(0, curList.length - 1), 0)]?.id || null;
  const next = sanitizeRestActivities(updater(cloneRestActivities(curList)));
  return commitRestActivitiesUpdate(next, activeId, toastMsg);
}

export function addRestRitualFromSettings(): void {
  const titleInp = byInput('settings-ritual-add-title');
  const descInp = byInput('settings-ritual-add-desc');
  const title = titleInp.value.trim().slice(0, 64);
  const desc = descInp.value.trim().slice(0, 160);
  if (!title) {
    showToast('Enter a rest ritual title first.');
    titleInp.focus();
    return;
  }
  if (getRestActivities(state).length >= MAX_REST_ACTIVITIES) {
    showToast(`Limit of ${MAX_REST_ACTIVITIES} rest rituals reached.`);
    return;
  }
  if (mutateRestActivities((list) => [...list, { id: makeId('rest'), title, desc }], 'Added rest ritual.')) {
    titleInp.value = '';
    descInp.value = '';
  }
}

export function saveRestRitualEdit(id: RestActivityId): void {
  const listEl = byId('settings-rituals-list');
  const tInp = listEl.querySelector<HTMLInputElement>(`[data-ritual-title-input="${id}"]`);
  const dInp = listEl.querySelector<HTMLInputElement>(`[data-ritual-desc-input="${id}"]`);
  const nextTitle = tInp ? tInp.value.trim().slice(0, 64) : '';
  const nextDesc = dInp ? dInp.value.trim().slice(0, 160) : '';
  settingsUi.editingRestId = null;
  if (!nextTitle) {
    renderSettingsModal();
    listEl.querySelector<HTMLElement>(`[data-ritual-edit="${id}"]`)?.focus();
    showToast('Rest ritual title cannot be empty.');
    return;
  }
  if (!mutateRestActivities((list) => list.map((r) => (r.id === id ? { ...r, title: nextTitle, desc: nextDesc } : r)), 'Updated rest ritual.')) {
    renderSettingsModal();
  }
  listEl.querySelector<HTMLElement>(`[data-ritual-edit="${id}"]`)?.focus();
}

export function deleteRestActivity(id: RestActivityId): boolean {
  if (!ensureWritable()) return false;
  const curList = getRestActivities(state);
  if (curList.length <= 1) return false;
  const activeId = curList[clampInt(getTimer().selectedRestIdx, 0, Math.max(0, curList.length - 1), 0)]?.id || null;
  if (settingsUi.editingRestId === id) settingsUi.editingRestId = null;
  const next = sanitizeRestActivities(cloneRestActivities(curList).filter((r) => r.id !== id));
  return commitRestActivitiesUpdate(next, activeId === id ? null : activeId, 'Removed rest ritual.');
}

export function resetRestActivitiesToDefault(): boolean {
  if (!ensureWritable()) return false;
  settingsUi.editingRestId = null;
  return commitRestActivitiesUpdate(null, null, 'Rest rituals linked to active voice default.');
}

function commitFrictionRulesUpdate(nextRules: FrictionRule[] | null, effectiveRules: readonly DeepReadonly<FrictionRule>[] | null, toastMsg?: string): boolean {
  const todayKey = getActiveDateKey();
  const orphanKeys = effectiveRules ? findTodayOrphanFrictionKeys(todayKey, new Set(effectiveRules.map((r) => r.id))) : [];
  if (!storage.mutateConfig((draft) => {
    draft.config.frictionRules = nextRules;
    const todayDay = draft.days[todayKey];
    if (todayDay) orphanKeys.forEach((k) => { delete todayDay.friction[k]; });
  }, { dayKey: orphanKeys.length > 0 ? todayKey : null, immediate: true })) return false;
  syncFocusIfActive(renderGuardrails);
  renderSettingsModal();
  invalidateViews(['plan', 'insights']);
  if (toastMsg) showToast(toastMsg);
  return true;
}

export function mutateFrictionRules(updater: (list: FrictionRule[]) => FrictionRule[], toastMsg?: string): boolean {
  if (!ensureWritable()) return false;
  const next = sanitizeFrictionRules(updater(cloneFrictionRules(getFrictionRules(state))));
  return commitFrictionRulesUpdate(next, null, toastMsg);
}

export function addCueItemFromSettings(): void {
  const inp = byInput('settings-cue-add-input');
  const text = inp.value.trim().slice(0, 96);
  if (!text) {
    showToast('Enter a checklist cue first.');
    inp.focus();
    return;
  }
  if (getFrictionRules(state).length >= MAX_FRICTION_RULES) {
    showToast(`Limit of ${MAX_FRICTION_RULES} cues reached.`);
    return;
  }
  if (mutateFrictionRules((list) => [...list, { id: makeId('cue'), text }], 'Added checklist item.')) inp.value = '';
}

export function saveCueEdit(id: RuleId): void {
  const listEl = byId('settings-cues-list');
  const inp = listEl.querySelector<HTMLInputElement>(`[data-cue-input="${id}"]`);
  const nextText = inp ? inp.value.trim().slice(0, 96) : '';
  settingsUi.editingRuleId = null;
  if (!nextText) {
    renderSettingsModal();
    listEl.querySelector<HTMLElement>(`[data-cue-edit="${id}"]`)?.focus();
    showToast('Checklist text cannot be empty.');
    return;
  }
  if (!mutateFrictionRules((list) => list.map((r) => (r.id === id ? { ...r, text: nextText } : r)), 'Updated checklist item.')) {
    renderSettingsModal();
  }
  listEl.querySelector<HTMLElement>(`[data-cue-edit="${id}"]`)?.focus();
}

export function deleteFrictionRule(id: RuleId): boolean {
  if (!ensureWritable()) return false;
  const cur = getFrictionRules(state);
  if (cur.length <= 1) return false;
  if (settingsUi.editingRuleId === id) settingsUi.editingRuleId = null;
  const next = cloneFrictionRules(cur).filter((r) => r.id !== id);
  return commitFrictionRulesUpdate(sanitizeFrictionRules(next), next, 'Removed checklist item.');
}

export function applyFrictionPreset(preset: 'calm' | 'direct' | 'default'): boolean {
  if (!ensureWritable()) return false;
  settingsUi.editingRuleId = null;
  const linkToVoice = preset === 'default' || preset === state.config.voice;
  const nextRules = linkToVoice ? null : cloneFrictionRules(preset === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const effectiveRules = nextRules || (state.config.voice === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const msg = preset === 'default'
    ? 'Checklist linked to active voice default.'
    : (preset === 'direct' ? 'Loaded Bed-Rule Guardrails (7).' : 'Loaded Calm Workspace Cues (7).');
  return commitFrictionRulesUpdate(nextRules, effectiveRules, msg);
}

export function openDataModal(openPaste = false): void {
  dataUi.pasteOpen = Boolean(openPaste) && storage.getMode() !== 'readonly';
  byTextArea('input-paste-backup').value = '';
  openModal('data-modal', dataUi.pasteOpen ? '#input-paste-backup' : '#btn-export', renderDataModal);
  if (storage.getMode() === 'idb' && !noteRepo.isIndexHydrated()) void noteRepo.ensureIndex();
}

export function toggleDataPasteDrawer(forceState: boolean | null = null): boolean {
  const next = typeof forceState === 'boolean' ? forceState : !dataUi.pasteOpen;
  if (next && !ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return false;
  dataUi.pasteOpen = next;
  if (next) byTextArea('input-paste-backup').value = '';
  renderDataModal();
  if (next) byIdOrNull('input-paste-backup')?.focus();
  else if (!byId('data-modal').hidden) byIdOrNull('btn-paste-json')?.focus();
  return next;
}

export function triggerBackupImportFile(): void {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return;
  byId('input-import-file').click();
}

export function buildCsvExport(s: ReadonlyWorkspaceState): { csv: string; count: number } {
  const rows: Array<Array<string | number>> = [[
    'date', 'time', 'goal', 'kind', 'domain', 'intent', 'minutes',
    'posture', 'source', 'rating_1to5', 'day_blocks', 'day_floor', 'day_floor_unit',
    'day_minutes', 'nap_free', 'recovery_wins', 'day_headline'
  ]];
  const dayKeys = typedKeys(s.days).filter(isValidIsoDate).sort();
  const validRuleIds = new Set(getFrictionRules(s).map((r) => r.id));
  for (const k of dayKeys) {
    const d = s.days[k];
    if (!d) continue;
    const sum = getDaySummary(d);
    const rhythm = resolveDayRhythm(s, k, d);
    const base: Array<string | number> = [
      sum.blocks, rhythm.floor, rhythm.unit, sum.focusMinutes,
      d.napFree === false ? 'no' : 'yes', sum.recoveryWins, d.headline || ''
    ];
    const blocks = getInscribedFocusBlocks(d).sort((a, b) => ((a.startAt || a.endAt || 0) - (b.startAt || b.endAt || 0)));
    if (blocks.length === 0) {
      if (isDayEngaged(d, validRuleIds)) rows.push([k, '', '', '', '', '', '', '', '', '', ...base]);
    } else {
      for (const blk of blocks) {
        const labels = resolveBlockLabels(blk, s);
        rows.push([
          k, formatTimeFromTs(blk.startAt || blk.endAt), labels.goalName, labels.goalKind,
          labels.domainName, blk.intent || '', blk.actualMin || 0, blk.posture || 'seated',
          blk.source || 'timer', blk.rating ?? '', ...base
        ]);
      }
    }
  }
  return { csv: rows.map((r) => r.map(formatCsvCell).join(',')).join('\n'), count: rows.length - 1 };
}

export async function exportCsv(): Promise<boolean> {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — CSV export cancelled.');
    return false;
  }
  const { csv, count } = buildCsvExport(state);
  const fname = `ekagrapatta-v${APP_VERSION}-sessions-${getActiveDateKey()}.csv`;
  downloadFile(fname, csv, 'text/csv;charset=utf-8');
  showToast(`Exported CSV (${count} ${count === 1 ? 'row' : 'rows'}).`);
  return true;
}

export function recordBackupTimestamp(ts = Date.now()): boolean {
  if (storage.getMode() === 'readonly') return false;
  const cleanTs = clampInt(ts, 0, Number.MAX_SAFE_INTEGER, Date.now());
  storage.mutateLocal((draft) => { draft.local.lastBackupAt = cleanTs; });
  renderDataModal();
  return true;
}

export function buildBackupPayload(
  s: ReadonlyWorkspaceState = state,
  snapTs = Date.now(),
  notesMap: NotesMap | null = null
): BackupPayloadV6 {
  const src = s;
  const days: PersistedDaysMap = {};
  for (const [k, d] of typedEntries(src.days)) {
    if (isValidIsoDate(k)) days[k] = extractDay(k, d);
  }
  const calendar: CalendarMap = {};
  for (const [id, evt] of typedEntries(src.calendar)) {
    if (evt.id) calendar[id] = cloneCalendarEvent(evt);
  }
  let resolvedNotes: NotesMap;
  if (notesMap !== null) {
    resolvedNotes = sanitizeNotes(notesMap);
  } else if (src === state) {
    const cached: NotesMap = {};
    for (const k of noteRepo.listKeys()) {
      const rec = noteRepo.getCached(k);
      if (rec) cached[k] = rec;
    }
    resolvedNotes = sanitizeNotes(cached);
  } else {
    resolvedNotes = {};
  }
  const { key: _cfgKey, ...cleanConfig } = extractMetaConfig(src);
  const { key: _wsKey, ...cleanWorkspace } = extractMetaWorkspace(src);
  return {
    app: 'ekagrapatta', schemaVersion: SCHEMA_VERSION, exportedAt: snapTs,
    meta: { config: cleanConfig, workspace: cleanWorkspace },
    goals: cloneGoals(src.goals), days, calendar, notes: resolvedNotes
  };
}

export async function exportBackup(): Promise<boolean> {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — JSON backup cancelled.');
    return false;
  }
  let allNotes: NotesMap;
  try { allNotes = await noteRepo.exportAll(); } catch (_err) {
    showToast('Could not read notes — JSON backup cancelled.');
    return false;
  }
  const snapTs = Date.now();
  recordBackupTimestamp(snapTs);
  const payload = buildBackupPayload(state, snapTs, allNotes);
  downloadFile(`ekagrapatta-v${APP_VERSION}-backup-${getActiveDateKey()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  showToast('Backup JSON exported (includes Goals, Settings, Days, Calendar & Notes).');
  return true;
}

export async function copyBackupJson(): Promise<boolean> {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — JSON copy cancelled.');
    return false;
  }
  let allNotes: NotesMap;
  try { allNotes = await noteRepo.exportAll(); } catch (_err) {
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

export function hasEkagraBackupSignature(parsed: unknown): parsed is Record<string, unknown> & {
  meta: { config: Record<string, unknown>; workspace: Record<string, unknown> };
  goals: unknown[];
  days: Record<string, unknown>;
} {
  if (!isRecord(parsed)) return false;
  const m = parsed['meta'];
  return parsed['app'] === 'ekagrapatta'
    && parsed['schemaVersion'] === SCHEMA_VERSION
    && isRecord(m) && isRecord(m['config']) && isRecord(m['workspace'])
    && Array.isArray(parsed['goals']) && isRecord(parsed['days']);
}

export async function applyBackupJsonText(rawText: string): Promise<boolean> {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return false;
  const trimmed = String(rawText || '').trim();
  if (!trimmed) { showToast('Paste a JSON backup first.'); return false; }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (_err) {
    showToast('Invalid JSON backup payload.');
    return false;
  }
  if (!hasEkagraBackupSignature(parsed)) { showToast(`Not a valid Ekagra Patta v${SCHEMA_VERSION} backup JSON.`); return false; }
  const nextState = sanitizeState({
    config: parsed.meta.config, workspace: parsed.meta.workspace,
    local: extractMetaLocal(state), device: extractDevicePrefs(state),
    goals: parsed.goals, days: parsed.days, calendar: parsed['calendar'] || {}
  });
  const nextNotes = sanitizeNotes(parsed['notes'] || {});
  const goalCount = nextState.goals.length;
  const dayCount = Object.keys(nextState.days).length;
  const calCount = Object.keys(nextState.calendar || {}).length;
  const noteCount = typedValues(nextNotes).filter((n) => n.body.trim()).length;
  const ok = window.confirm(
    `Replace all current data with this backup?\n\n`
    + `• ${goalCount} Goal/Track ${goalCount === 1 ? 'item' : 'items'}\n`
    + `• ${dayCount} logged ${dayCount === 1 ? 'day' : 'days'}\n`
    + (calCount > 0 ? `• ${calCount} calendar ${calCount === 1 ? 'event' : 'events'}\n` : '')
    + `• ${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`
  );
  if (!ok) return false;

  clearPendingRemoteSync();
  clearPendingDayHeadline();
  MODAL_IDS.forEach((id) => closeModal(id, { skipFlush: true, skipNavSync: true }));
  const committed = await storage.replaceAll(nextState, nextNotes);
  const storageMode = storage.getMode();
  if (storageMode === 'readonly') { syncAppNav('pop-if-match'); return false; }
  resetEphemeralUiForBackup();
  clearLiveTimer();
  checkMidnightRollover();
  resetTimer({ resetPhase: true, statusMsg: getVoiceCopy(state.config.voice).timerInit });
  renderAll();
  syncAppNav('pop-if-match');
  if (storageMode === 'idb') {
    showToast(committed ? 'Backup imported into IndexedDB.' : 'Backup loaded in memory — IndexedDB commit failed (retry queued).');
  } else {
    showToast('Backup imported into session memory (IndexedDB unavailable).');
  }
  return committed;
}

export function importBackup(file: File | null | undefined): void {
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => { showToast('Could not read the selected backup file.'); };
  reader.onload = () => { void applyBackupJsonText(String(reader.result || '')); };
  reader.readAsText(file);
}

let profileSwitchInFlight = false;

function resetAllRuntimeCachesForProfileSwitch(): void {
  resetCalendarCaches();
  resetSelectorCaches();
  resetAnalyticsCaches();
  resetDaylinePulseCache();
  resetFocusRenderCache();
  resetInsightsChartCache();
  resetPlanViewCaches();
  resetEphemeralUiForBackup();
}

async function switchProfile(profileId: string): Promise<boolean> {
  if (profileSwitchInFlight) return false;
  if (typeof profileId !== 'string') return false;
  const targetId = profileId === '' ? '' : normalizeProfileId(profileId);
  if (profileId !== '' && !targetId) return false;
  const reg = readProfileRegistry();
  if (!reg.profiles.some((p) => p.id === targetId)) return false;
  if (targetId === storage.getScope().profileId && storage.getMode() !== 'init') return true;

  profileSwitchInFlight = true;
  try {
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && typeof activeEl.blur === 'function') activeEl.blur();
    flushPendingDayHeadline(true);
    clearPendingRemoteSync();
    MODAL_IDS.forEach((id) => closeModal(id, { skipFlush: false, skipNavSync: true, skipFocusRestore: true }));
    clearLastFocusedModalTrigger();
    detachTimerForProfileSwitch();
    resetAllRuntimeCachesForProfileSwitch();
    const nextScope = targetId ? createStorageScope(targetId) : storageScope;
    const ok = await storage.rebindScope(nextScope);
    if (ok) setActiveProfileId(targetId);
    checkMidnightRollover();
    await syncOrRestoreTimerAfterHydrate();
    renderAll();
    syncAppNav('replace');
    return ok;
  } finally {
    profileSwitchInFlight = false;
  }
}

export const profileContainer: AppProfileContainer = {
  getActiveProfileId: () => storage.getScope().profileId,
  getScope: () => storage.getScope(),
  listProfiles: () => readProfileRegistry().profiles,
  createProfile: (label, email = null, preferredId = '') => registerProfileEntry(label, email, preferredId),
  renameProfile: (profileId, label) => renameProfileEntry(profileId, label),
  deleteProfile: (profileId) => {
    const cleanId = normalizeProfileId(profileId);
    if (!cleanId || cleanId === storage.getScope().profileId) return false;
    return removeProfileEntry(cleanId);
  },
  switchProfile
};
