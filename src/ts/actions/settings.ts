/* =========================================================================
 * 6B. SETTINGS, FLOOR RHYTHM, SEASONS, DAYLINE HOURS, RITUALS & CUES ACTIONS
 * ========================================================================= */
import {
  CALM_FRICTION_RULES,
  DAY_MODES,
  DAY_MODE_CYCLE,
  DAY_RHYTHM_PRESETS,
  DEFAULT_FLOOR_MODES,
  DEFAULT_FLOOR_OFFSETS,
  DEFAULT_RHYTHM_WEEK,
  DESIGN_CRAFT_KEYS,
  DIRECT_FRICTION_RULES,
  MAX_DAY_CUTOFF_MIN,
  MAX_DAY_END_MIN,
  MAX_FRICTION_RULES,
  MAX_REST_ACTIVITIES,
  MAX_RHYTHM_SEASONS,
  TEXT_SCALES,
  WEEKDAYS,
  getVoiceCopy
} from '../core/constants';
import {
  clampInt,
  convertFloorValue,
  dateKeyOffset,
  formatDayWindowSpan,
  isOneOf,
  isValidIsoDate,
  makeId,
  typedKeys
} from '../core/utils';
import { byId, byIdOrNull, modalDom } from '../core/dom';
import {
  cloneFrictionRules,
  cloneRestActivities,
  cloneRhythmProfile,
  getDesignCraft,
  getFrictionRules,
  getRailModules,
  getRestActivities,
  hasAnyRailModule,
  isRailExpanded,
  sanitizeDayCutoff,
  sanitizeDayWindow,
  sanitizeFloorUnit,
  sanitizeFrictionRules,
  sanitizeModeCalc,
  sanitizeRailState,
  sanitizeRestActivities,
  sanitizeRhythmProfile,
  sanitizeRhythmSeasons,
  sanitizeTextScale
} from '../core/schema';
import { state } from '../core/store';
import { computeScheduledModeFloor } from '../core/selectors';
import { storage } from '../storage/engine';
import {
  checkMidnightRollover,
  getActiveDateKey,
  getSeasonDraftProfile,
  setFocusUiState,
  setPlanUiState,
  setSettingsUiState,
  settingsUi,
  showToast,
  syncAppNav
} from '../runtime/state';
import {
  getTimer,
  resolveRestSelectionIdx,
  setTimerSelectedRestIdx,
  syncActiveFocusContext
} from '../timer/engine';
import { ensureModalMounted, renderSettingsModal } from '../views/modals';
import { batchUiUpdates, runViewTransition } from '../views/shell';
import { ensureWritable, openModal } from './focus';
import type {
  AppVoice,
  DayMode,
  DeepReadonly,
  DesignCraft,
  FloorUnit,
  FrictionRule,
  IsoDateKey,
  ModalDomHtmlId,
  ModeCalcType,
  RailModules,
  RailState,
  ReadonlyRhythmProfile,
  RestActivity,
  RestActivityId,
  RhythmProfile,
  RhythmSeason,
  RhythmWeek,
  RuleId,
  SeasonId,
  SettingsUi,
  TextScale,
  WeekdayKey
} from '../types/index';

const settingsDom = modalDom('settings-modal');

interface SetDayRhythmOptions {
  dayStartMin?: number | null;
  dayEndMin?: number | null;
  dayCutoffMin?: number | null;
}

export function openSettingsModal(tab: SettingsUi['tab'] = 'prefs', focusSelector: string | null = null): void {
  setSettingsUiState({
    tab: tab === 'guide' ? 'guide' : 'prefs',
    editingRuleId: null,
    editingRestId: null,
    ritualsOpen: focusSelector === '#settings-ritual-add-title',
    cuesOpen: false,
    seasonsOpen: focusSelector === '#btn-toggle-settings-seasons',
    seasonFormOpen: false,
    editingSeasonId: null
  });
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
  setSettingsUiState({
    tab: clean,
    editingRuleId: null,
    editingRestId: null,
    seasonFormOpen: false,
    editingSeasonId: null
  });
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
  if (!storage.mutateConfig((draft) => { draft.config.voice = v; }, { immediate: true })) return;
  showToast(`Voice switched to ${v === 'direct' ? 'Direct' : 'Calm'}.`);
}

export function setRailState(nextState: RailState): void {
  const rs = sanitizeRailState(nextState);
  if (state.device.railState === rs) return;
  if (!ensureWritable()) return;
  storage.mutateDevice((draft) => { draft.device.railState = rs; });
}

export function toggleRailExpanded(): void {
  if (!hasAnyRailModule(state)) return;
  if (!ensureWritable()) return;
  const next: RailState = isRailExpanded(state) ? 'collapsed' : 'open';
  runViewTransition(() => {
    storage.mutateDevice((draft) => { draft.device.railState = next; });
  }, 'layout');
}

export function setRailModule(modKey: keyof RailModules, enabled: boolean): void {
  if (modKey !== 'posture' && modKey !== 'cues' && modKey !== 'sleep') return;
  if (!ensureWritable()) { renderSettingsModal(); return; }
  const next = Boolean(enabled);
  const cur = getRailModules(state);
  if (cur[modKey] === next) return;
  batchUiUpdates(() => {
    storage.mutateDevice((draft) => { draft.device.railModules = { ...cur, [modKey]: next }; });
    if (modKey === 'cues' && !next) setSettingsUiState({ cuesOpen: false, editingRuleId: null });
    byId('ins-qual-sub').textContent = getVoiceCopy(state.config.voice).insQualSub(getRailModules(state));
  });
}

export function setRestRatingPrompt(enabled: boolean): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const next = Boolean(enabled);
  if (state.config.restRatingPrompt === next) return false;
  storage.mutateConfig((draft) => { draft.config.restRatingPrompt = next; }, { immediate: true });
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
  return true;
}

export function stepDefaultFloorMode(modeKey: DayMode, delta: number): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const stepped = stepProfileModeValue(state.config.defaultRhythm, state.config.floorUnit, modeKey, delta);
  if (!stepped) return false;
  const nextProf = sanitizeRhythmProfile(stepped, state.config.floorUnit, false);
  storage.mutateConfig((draft) => { draft.config.defaultRhythm = nextProf; }, { immediate: true });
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
  showToast('Weekly rhythm reset to Standard for all days.');
  return true;
}

function loadSeasonDraftFromProfile(unit: FloorUnit, prof: ReadonlyRhythmProfile): void {
  const cleanUnit = sanitizeFloorUnit(unit);
  setSettingsUiState({
    seasonDraftUnit: cleanUnit,
    seasonDraftModeCalc: sanitizeModeCalc(prof?.modeCalc),
    seasonDraftModes: { ...(prof?.modes || DEFAULT_FLOOR_MODES[cleanUnit]) },
    seasonDraftOffsets: { ...(prof?.offsets || DEFAULT_FLOOR_OFFSETS[cleanUnit]) },
    seasonDraftCustomWeek: Boolean(prof?.week),
    seasonDraftWeek: prof?.week ? { ...prof.week } : { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) }
  });
}

export function openRhythmSeasonForm(editId: SeasonId | null = null): boolean {
  if (!ensureWritable()) return false;
  const existing = editId ? ((state.config.seasons || []).find((sn) => sn.id === editId) || null) : null;
  if (editId && !existing) return false;
  if (!existing && (state.config.seasons || []).length >= MAX_RHYTHM_SEASONS) {
    showToast(`Limit of ${MAX_RHYTHM_SEASONS} rhythm seasons reached.`);
    return false;
  }
  ensureModalMounted('settings-modal');
  batchUiUpdates(() => {
    setSettingsUiState({ seasonsOpen: true, seasonFormOpen: true, editingSeasonId: existing ? existing.id : null });
    if (existing) {
      settingsDom.byInput('season-name-input').value = existing.name;
      settingsDom.byInput('season-start-input').value = existing.startDate;
      settingsDom.byInput('season-end-input').value = existing.endDate;
      settingsDom.byInput('season-note-input').value = existing.note || '';
      loadSeasonDraftFromProfile(existing.unit, existing);
    } else {
      let defaultStart = getActiveDateKey();
      for (const sn of (state.config.seasons || [])) {
        const candidateEnd = dateKeyOffset(defaultStart, 29);
        if (sn && sn.startDate <= candidateEnd && sn.endDate >= defaultStart) {
          defaultStart = dateKeyOffset(sn.endDate, 1);
        }
      }
      settingsDom.byInput('season-name-input').value = '';
      settingsDom.byInput('season-start-input').value = defaultStart;
      settingsDom.byInput('season-end-input').value = dateKeyOffset(defaultStart, 29);
      settingsDom.byInput('season-note-input').value = '';
      loadSeasonDraftFromProfile(state.config.floorUnit, { ...state.config.defaultRhythm, week: null });
    }
  });
  byIdOrNull('season-name-input')?.focus();
  return true;
}

export function cloneCurrentRhythmIntoSeasonForm(): boolean {
  if (!ensureWritable()) return false;
  loadSeasonDraftFromProfile(state.config.floorUnit, {
    ...state.config.defaultRhythm,
    week: settingsUi.seasonDraftCustomWeek ? state.config.defaultRhythm.week : null
  });
  showToast('Pre-filled season floors from your current rhythm.');
  return true;
}

export function closeRhythmSeasonForm(): void {
  setSettingsUiState({ seasonFormOpen: false, editingSeasonId: null });
}

export function setSeasonDraftUnit(nextUnit: FloorUnit): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const clean = sanitizeFloorUnit(nextUnit);
  if (settingsUi.seasonDraftUnit === clean) return false;
  const curProf = getSeasonDraftProfile();
  const conv = convertRhythmProfileUnit(curProf, settingsUi.seasonDraftUnit, clean, state.config.focusMin);
  setSettingsUiState({ seasonDraftUnit: clean, seasonDraftModes: { ...conv.modes }, seasonDraftOffsets: { ...conv.offsets } });
  return true;
}

export function setSeasonDraftModeCalc(nextCalc: ModeCalcType): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const clean = sanitizeModeCalc(nextCalc);
  if (settingsUi.seasonDraftModeCalc === clean) return false;
  const switched = switchProfileModeCalc(getSeasonDraftProfile(), settingsUi.seasonDraftUnit, clean);
  setSettingsUiState({ seasonDraftModeCalc: switched.modeCalc, seasonDraftModes: { ...switched.modes }, seasonDraftOffsets: { ...switched.offsets } });
  return true;
}

export function stepSeasonDraftMode(modeKey: DayMode, delta: number): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const nextProf = stepProfileModeValue(getSeasonDraftProfile(), settingsUi.seasonDraftUnit, modeKey, delta);
  if (!nextProf) return false;
  setSettingsUiState({ seasonDraftModes: { ...nextProf.modes }, seasonDraftOffsets: { ...nextProf.offsets } });
  return true;
}

export function setSeasonDraftCustomWeek(enabled: boolean): boolean {
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const nextCustom = Boolean(enabled);
  setSettingsUiState({
    seasonDraftCustomWeek: nextCustom,
    ...(nextCustom && !settingsUi.seasonDraftWeek ? { seasonDraftWeek: { ...(state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) } } : {})
  });
  return true;
}

export function cycleSeasonDraftWeekday(dowKey: WeekdayKey): boolean {
  const match = WEEKDAYS.find((w) => w.key === dowKey);
  if (!match) return false;
  if (!ensureWritable()) { renderSettingsModal(); return false; }
  const wk: RhythmWeek = { ...(settingsUi.seasonDraftWeek || state.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK) };
  const cur = wk[match.key] || 'standard';
  wk[match.key] = DAY_MODE_CYCLE[(DAY_MODE_CYCLE.indexOf(cur) + 1) % DAY_MODE_CYCLE.length] || 'standard';
  setSettingsUiState({ seasonDraftWeek: wk });
  return true;
}

export function saveRhythmSeason(): boolean {
  if (!ensureWritable()) return false;
  const name = settingsDom.byInput('season-name-input').value.trim().slice(0, 48);
  const startDate = settingsDom.byInput('season-start-input').value;
  const endDate = settingsDom.byInput('season-end-input').value;
  const note = settingsDom.byInput('season-note-input').value.trim().slice(0, 160);
  if (!name) {
    showToast('Enter a season name.');
    settingsDom.byId('season-name-input').focus();
    return false;
  }
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    showToast('Choose valid start and end dates.');
    return false;
  }
  if (endDate < startDate) {
    showToast('End date must be on or after start date.');
    settingsDom.byId('season-end-input').focus();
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
  const ok = batchUiUpdates(() => {
    if (!storage.mutateConfig((draft) => { draft.config.seasons = nextList; }, { immediate: true })) return false;
    setSettingsUiState({ seasonFormOpen: false, editingSeasonId: null });
    return true;
  });
  if (!ok) return false;
  showToast(editId ? `Updated season "${name}".` : `Added rhythm season "${name}".`);
  return true;
}

export function deleteRhythmSeason(id: SeasonId): boolean {
  if (!ensureWritable()) return false;
  const existing = (state.config.seasons || []).find((sn) => sn.id === id);
  if (!existing) return false;
  const ok = batchUiUpdates(() => {
    if (!storage.mutateConfig((draft) => {
      draft.config.seasons = (draft.config.seasons || []).filter((sn) => sn.id !== id);
    }, { immediate: true })) return false;
    if (settingsUi.editingSeasonId === id) setSettingsUiState({ seasonFormOpen: false, editingSeasonId: null });
    return true;
  });
  if (!ok) return false;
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
  batchUiUpdates(() => {
    storage.mutateConfig((draft) => {
      draft.config.dayCutoffMin = nextCut;
      draft.config.dayWindow = nextWin;
    }, { immediate: true });
    setPlanUiState({ studioPadBeforeMin: 0, studioPadAfterMin: 0 });
  });
  checkMidnightRollover();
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
  storage.mutateDevice((draft) => { draft.device.textScale = clean; }, { affectsViews: false });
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
  batchUiUpdates(() => {
    storage.mutateDevice((draft) => { draft.device.designCraft = { ...cur, [key]: next }; });
    syncActiveFocusContext(false);
  });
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
    setSettingsUiState({ ritualsOpen: !settingsUi.ritualsOpen });
  } else if (section === 'cues') {
    if (!getRailModules(state).cues) return false;
    setSettingsUiState({ cuesOpen: !settingsUi.cuesOpen });
  } else if (section === 'seasons') {
    setSettingsUiState({ seasonsOpen: !settingsUi.seasonsOpen });
  } else return false;
  return true;
}

export function startSettingsRowEdit(
  edit: { uiKey: 'editingRuleId'; id: RuleId } | { uiKey: 'editingRestId'; id: RestActivityId },
  listId: ModalDomHtmlId<'settings-modal'>,
  inputAttr: string
): void {
  if (edit.uiKey === 'editingRuleId') setSettingsUiState({ editingRuleId: edit.id });
  else setSettingsUiState({ editingRestId: edit.id });
  const inp = settingsDom.byId(listId).querySelector<HTMLInputElement>(`[${inputAttr}="${edit.id}"]`);
  if (inp) { inp.focus(); inp.select(); }
}

export function cancelSettingsRowEdit(uiKey: 'editingRuleId' | 'editingRestId', id: RuleId | RestActivityId, listId: ModalDomHtmlId<'settings-modal'>, editAttr: string): void {
  setSettingsUiState(uiKey === 'editingRuleId' ? { editingRuleId: null } : { editingRestId: null });
  settingsDom.byId(listId).querySelector<HTMLElement>(`[${editAttr}="${id}"]`)?.focus();
}

export function deleteSettingsRowAndFocus<Id extends string, T extends { id: Id }>(
  id: Id, getListFn: () => readonly T[], deleteFn: (targetId: Id) => boolean,
  listId: ModalDomHtmlId<'settings-modal'>, editAttr: string, fallbackId: ModalDomHtmlId<'settings-modal'>
): void {
  const delIdx = getListFn().findIndex((r) => r.id === id);
  if (!deleteFn(id)) return;
  const next = getListFn();
  const row = next[Math.min(Math.max(0, delIdx), next.length - 1)];
  (row ? settingsDom.byId(listId).querySelector<HTMLElement>(`[${editAttr}="${row.id}"]`) : byIdOrNull(fallbackId))?.focus();
}

export function focusMovedRowControl(listId: ModalDomHtmlId<'settings-modal'>, moveAttr: string, dirAttr: string, editAttr: string, id: string, dir: number): void {
  const listEl = settingsDom.byId(listId);
  const sameBtn = listEl.querySelector<HTMLButtonElement>(`[${moveAttr}="${id}"][${dirAttr}="${dir}"]`);
  const oppBtn = listEl.querySelector<HTMLButtonElement>(`[${moveAttr}="${id}"][${dirAttr}="${-dir}"]`);
  const tgt = (sameBtn && !sameBtn.disabled) ? sameBtn : ((oppBtn && !oppBtn.disabled) ? oppBtn : null);
  (tgt || listEl.querySelector<HTMLElement>(`[${editAttr}="${id}"]`))?.focus();
}

function commitRestActivitiesUpdate(nextActivities: RestActivity[] | null, preferredActiveId: RestActivityId | null, toastMsg?: string): boolean {
  const ok = batchUiUpdates(() => {
    const res = storage.mutateConfigWith((draft) => {
      draft.config.restActivities = nextActivities;
      const nextIdx = resolveRestSelectionIdx(preferredActiveId, draft);
      draft.local.lastRestIdx = nextIdx;
      return nextIdx;
    }, { local: true, immediate: true });
    if (!res.mutated) return false;
    setTimerSelectedRestIdx(res.value);
    if (getRestActivities(state).length <= 1) setFocusUiState({ restListOpen: false });
    return true;
  });
  if (!ok) return false;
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
  const titleInp = settingsDom.byInput('settings-ritual-add-title');
  const descInp = settingsDom.byInput('settings-ritual-add-desc');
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
  const listEl = settingsDom.byId('settings-rituals-list');
  const tInp = listEl.querySelector<HTMLInputElement>(`[data-ritual-title-input="${id}"]`);
  const dInp = listEl.querySelector<HTMLInputElement>(`[data-ritual-desc-input="${id}"]`);
  const nextTitle = tInp ? tInp.value.trim().slice(0, 64) : '';
  const nextDesc = dInp ? dInp.value.trim().slice(0, 160) : '';
  batchUiUpdates(() => {
    setSettingsUiState({ editingRestId: null });
    if (!nextTitle) return;
    mutateRestActivities((list) => list.map((r) => (r.id === id ? { ...r, title: nextTitle, desc: nextDesc } : r)), 'Updated rest ritual.');
  });
  if (!nextTitle) {
    listEl.querySelector<HTMLElement>(`[data-ritual-edit="${id}"]`)?.focus();
    showToast('Rest ritual title cannot be empty.');
    return;
  }
  listEl.querySelector<HTMLElement>(`[data-ritual-edit="${id}"]`)?.focus();
}

export function deleteRestActivity(id: RestActivityId): boolean {
  if (!ensureWritable()) return false;
  const curList = getRestActivities(state);
  if (curList.length <= 1) return false;
  const activeId = curList[clampInt(getTimer().selectedRestIdx, 0, Math.max(0, curList.length - 1), 0)]?.id || null;
  const next = sanitizeRestActivities(cloneRestActivities(curList).filter((r) => r.id !== id));
  return batchUiUpdates(() => {
    if (settingsUi.editingRestId === id) setSettingsUiState({ editingRestId: null });
    return commitRestActivitiesUpdate(next, activeId === id ? null : activeId, 'Removed rest ritual.');
  });
}

export function resetRestActivitiesToDefault(): boolean {
  if (!ensureWritable()) return false;
  return batchUiUpdates(() => {
    setSettingsUiState({ editingRestId: null });
    return commitRestActivitiesUpdate(null, null, 'Rest rituals linked to active voice default.');
  });
}

function commitFrictionRulesUpdate(nextRules: FrictionRule[] | null, effectiveRules: readonly DeepReadonly<FrictionRule>[] | null, toastMsg?: string): boolean {
  const todayKey = getActiveDateKey();
  const orphanKeys = effectiveRules ? findTodayOrphanFrictionKeys(todayKey, new Set(effectiveRules.map((r) => r.id))) : [];
  if (!storage.mutateConfig((draft) => {
    draft.config.frictionRules = nextRules;
    const todayDay = draft.days[todayKey];
    if (todayDay) orphanKeys.forEach((k) => { delete todayDay.friction[k]; });
  }, { dayKey: orphanKeys.length > 0 ? todayKey : null, immediate: true })) return false;
  // Reactive scheduler updates active view + open Settings modal on mutateConfig
  if (toastMsg) showToast(toastMsg);
  return true;
}

export function mutateFrictionRules(updater: (list: FrictionRule[]) => FrictionRule[], toastMsg?: string): boolean {
  if (!ensureWritable()) return false;
  const next = sanitizeFrictionRules(updater(cloneFrictionRules(getFrictionRules(state))));
  return commitFrictionRulesUpdate(next, null, toastMsg);
}

export function addCueItemFromSettings(): void {
  const inp = settingsDom.byInput('settings-cue-add-input');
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
  const listEl = settingsDom.byId('settings-cues-list');
  const inp = listEl.querySelector<HTMLInputElement>(`[data-cue-input="${id}"]`);
  const nextText = inp ? inp.value.trim().slice(0, 96) : '';
  batchUiUpdates(() => {
    setSettingsUiState({ editingRuleId: null });
    if (!nextText) return;
    mutateFrictionRules((list) => list.map((r) => (r.id === id ? { ...r, text: nextText } : r)), 'Updated checklist item.');
  });
  if (!nextText) {
    listEl.querySelector<HTMLElement>(`[data-cue-edit="${id}"]`)?.focus();
    showToast('Checklist text cannot be empty.');
    return;
  }
  listEl.querySelector<HTMLElement>(`[data-cue-edit="${id}"]`)?.focus();
}

export function deleteFrictionRule(id: RuleId): boolean {
  if (!ensureWritable()) return false;
  const cur = getFrictionRules(state);
  if (cur.length <= 1) return false;
  const next = cloneFrictionRules(cur).filter((r) => r.id !== id);
  return batchUiUpdates(() => {
    if (settingsUi.editingRuleId === id) setSettingsUiState({ editingRuleId: null });
    return commitFrictionRulesUpdate(sanitizeFrictionRules(next), next, 'Removed checklist item.');
  });
}

export function applyFrictionPreset(preset: 'calm' | 'direct' | 'default'): boolean {
  if (!ensureWritable()) return false;
  const linkToVoice = preset === 'default' || preset === state.config.voice;
  const nextRules = linkToVoice ? null : cloneFrictionRules(preset === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const effectiveRules = nextRules || (state.config.voice === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const msg = preset === 'default'
    ? 'Checklist linked to active voice default.'
    : (preset === 'direct' ? 'Loaded Bed-Rule Guardrails (7).' : 'Loaded Calm Workspace Cues (7).');
  return batchUiUpdates(() => {
    setSettingsUiState({ editingRuleId: null });
    return commitFrictionRulesUpdate(nextRules, effectiveRules, msg);
  });
}
